import { randomUUID } from "node:crypto";
import {
  supplierId,
  type CorrelationId,
  type CustomerId,
  type CustomerInvoiceDocumentProvider,
  type OrderId,
} from "../../packages/platform/src/contracts.js";
import {
  decryptFulfillmentSecret,
  fulfillmentEncryptionAlgorithm,
  fulfillmentEncryptionVersion,
} from "../../packages/platform/src/fulfillment/secure-key-fulfillment.js";
import { DevelopmentKeyManagementProvider } from "../key-management/development-provider.js";
import type { Queryable } from "../postgres/client.js";
import { PostgresAuditEventRepository } from "../postgres/repositories.js";
import {
  SyntheticStagingInvoiceDocumentProvider,
  type SyntheticStagingInvoiceFixture,
} from "./staging-invoice-document.js";

interface OwnedPurchase {
  readonly customerId: CustomerId;
  readonly orderId: OrderId;
}

// Both downloads must belong to a completed synthetic checkout, not a supplier
// fulfillment or an order whose funds or ownership are no longer confirmed.
const eligiblePurchase = `
  FROM keycore_orders o
  JOIN fulfillment_operations f ON f.order_id = o.id
  JOIN fulfillment_secrets s ON s.id = f.encrypted_secret_id AND s.fulfillment_id = f.id
  WHERE o.customer_id = $1 AND o.id = $2
    AND o.idempotency_key LIKE 'staging:checkout:order:%'
    AND o.status = 'COMPLETED' AND o.payment_status = 'CAPTURED'
    AND o.risk_status = 'APPROVED' AND o.refund_status = 'NOT_REQUESTED'
    AND o.fulfillment_status = 'SUCCEEDED'
    AND f.supplier_id = 'staging-synthetic'
    AND f.external_supplier_order_id = 'staging-' || o.id::text
    AND f.retrieval_state = 'RETRIEVED'
`;

export class PostgresStagingPurchaseDocuments implements CustomerInvoiceDocumentProvider {
  private readonly keyManagement: DevelopmentKeyManagementProvider;

  public constructor(
    private readonly database: Queryable,
    masterKeyMaterialBase64: string,
    masterKeyVersion: string,
  ) {
    this.keyManagement = new DevelopmentKeyManagementProvider({
      environmentName: "staging",
      masterKeyMaterialBase64,
      masterKeyVersion,
    });
  }

  public async findInvoice(
    input: OwnedPurchase,
  ): Promise<SyntheticStagingInvoiceFixture | null> {
    const result = await this.database.query<{
      operator_reference: string;
      issued_at: Date;
      product_title: string;
      currency: string;
      total_minor: string;
    }>(
      `SELECT o.operator_reference, f.retrieved_at AS issued_at,
         COALESCE((SELECT title FROM products WHERE id = o.product_id), 'Digital product') AS product_title,
         o.currency, o.customer_amount_minor::text AS total_minor
       ${eligiblePurchase} LIMIT 2`,
      [input.customerId, input.orderId],
    );
    const row = result.rows[0];
    if (result.rows.length !== 1 || !row?.issued_at) return null;
    return {
      ...input,
      invoiceReference: `TEST-${row.operator_reference}`,
      issuedAt: row.issued_at.toISOString(),
      productTitle: row.product_title,
      currency: row.currency,
      totalMinor: row.total_minor,
    };
  }

  public async getDocument(
    input: SyntheticStagingInvoiceFixture,
  ): ReturnType<CustomerInvoiceDocumentProvider["getDocument"]> {
    const invoice = await this.findInvoice({
      customerId: input.customerId,
      orderId: input.orderId,
    });
    return invoice
      ? new SyntheticStagingInvoiceDocumentProvider(invoice).getDocument(input)
      : { status: "NOT_AVAILABLE" };
  }

  public async reveal(
    input: OwnedPurchase & { readonly correlationId: CorrelationId },
  ): Promise<Uint8Array | null> {
    const result = await this.database.query<{
      id: string;
      external_supplier_order_id: string;
      ciphertext: Buffer;
      encryption_nonce: Buffer;
      encryption_tag: Buffer;
      wrapped_data_encryption_key: Buffer;
      encryption_key_id: string;
      encryption_version: number;
      encryption_algorithm: string;
    }>(
      `SELECT f.id::text, f.external_supplier_order_id, s.ciphertext,
         s.encryption_nonce, s.encryption_tag, s.wrapped_data_encryption_key,
         s.encryption_key_id, s.encryption_version, s.encryption_algorithm
       ${eligiblePurchase} LIMIT 2`,
      [input.customerId, input.orderId],
    );
    const row = result.rows[0];
    if (
      result.rows.length !== 1 ||
      !row ||
      row.encryption_version !== fulfillmentEncryptionVersion ||
      row.encryption_algorithm !== fulfillmentEncryptionAlgorithm
    )
      return null;

    const value = await decryptFulfillmentSecret(
      {
        algorithm: row.encryption_algorithm,
        authenticationTag: row.encryption_tag,
        ciphertext: row.ciphertext,
        encryptionKeyId: row.encryption_key_id,
        encryptionVersion: row.encryption_version,
        nonce: row.encryption_nonce,
        wrappedDataEncryptionKey: row.wrapped_data_encryption_key,
      },
      {
        externalSupplierOrderId: row.external_supplier_order_id,
        fulfillmentId: row.id,
        supplierId: supplierId("staging-synthetic"),
      },
      this.keyManagement,
    );
    try {
      const prefix = Buffer.from("SYNTHETIC_");
      if (
        value.length > 128 ||
        value.length <= prefix.length ||
        !prefix.every((byte, index) => byte === value[index])
      )
        return null;
      await new PostgresAuditEventRepository(this.database).append({
        actor: { id: input.customerId, type: "CUSTOMER" },
        correlationId: input.correlationId,
        entity: { id: input.orderId, type: "ORDER" },
        environment: "STAGING",
        eventType: "KEY_REVEALED",
        metadata: { mode: "SYNTHETIC_STAGING" },
        outcome: "SUCCEEDED",
        reasonCode: "CUSTOMER_EXPLICIT_BROWSER_REVEAL",
        timestampUtc: new Date(),
        uuid: randomUUID(),
      });
      return Uint8Array.from(value);
    } finally {
      value.fill(0);
    }
  }
}
