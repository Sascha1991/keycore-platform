import { randomUUID } from "node:crypto";
import {
  FraudRiskService,
  fraudRiskPolicyVersion,
  hasAdminCapability,
  type AdminPrincipal,
  type CorrelationId,
  type FraudManualReviewResolution,
} from "../../packages/platform/src/contracts.js";
import type { Queryable, TransactionalQueryable } from "../postgres/client.js";
import { PostgresFraudRiskRepository } from "../postgres/fraud-risk-repositories.js";
import { PostgresAuditEventRepository } from "../postgres/repositories.js";

interface DecisionInput {
  readonly principal: AdminPrincipal;
  readonly reviewId: string;
  readonly resolution: FraudManualReviewResolution;
  readonly correlationId: CorrelationId;
}

export interface StagingFraudDecisionPort {
  canDecide(principal: AdminPrincipal, reviewId: string): Promise<boolean>;
  decide(
    input: DecisionInput,
  ): Promise<"DECIDED" | "REPLAY" | "CONFLICT" | "UNAVAILABLE">;
}

export const mayDecideStagingFraud = (principal: AdminPrincipal): boolean =>
  hasAdminCapability(principal, "ADMIN_ACCESS") &&
  hasAdminCapability(principal, "FRAUD_REVIEW_VIEW") &&
  hasAdminCapability(principal, "FRAUD_REVIEW_MANAGE");

export class PostgresStagingFraudDecisions implements StagingFraudDecisionPort {
  public constructor(
    private readonly database: TransactionalQueryable,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public async canDecide(
    principal: AdminPrincipal,
    reviewId: string,
  ): Promise<boolean> {
    if (!mayDecideStagingFraud(principal) || principal.expiresAt <= this.now())
      return false;
    return (await eligibleCase(this.database, reviewId, false)) === "OPEN";
  }

  public async decide(
    input: DecisionInput,
  ): ReturnType<StagingFraudDecisionPort["decide"]> {
    const now = this.now();
    if (
      !mayDecideStagingFraud(input.principal) ||
      input.principal.expiresAt <= now
    )
      return "UNAVAILABLE";
    if (input.resolution !== "APPROVE" && input.resolution !== "REJECT")
      return "UNAVAILABLE";

    try {
      return await this.database.transaction(async (client) => {
        await client.query("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE");
        const status = await eligibleCase(client, input.reviewId, true);
        if (!status) return "UNAVAILABLE";
        const expectedStatus =
          input.resolution === "APPROVE" ? "APPROVED" : "REJECTED";
        if (status !== "OPEN")
          return status === expectedStatus ? "REPLAY" : "CONFLICT";

        // Keep the domain's row update and the operator audit in one transaction.
        const transaction: TransactionalQueryable = {
          query: client.query.bind(client),
          transaction: (callback) => callback(client),
        };
        const repository = new PostgresFraudRiskRepository(transaction);
        const review = await repository.findFraudReviewCaseById(input.reviewId);
        if (!review) return "UNAVAILABLE";

        const current = await repository.getCurrentEvaluation(review.orderId);
        if (
          current?.riskDecisionId !== review.evaluationId ||
          current.policyVersion !== fraudRiskPolicyVersion ||
          current.decision !== "REVIEW"
        )
          return "CONFLICT";

        const service = new FraudRiskService({
          repository,
          environment: "STAGING",
          now: () => now,
          manualReviewAuthority: {
            authorizeResolution: async (request) =>
              request.caseId === review.caseId &&
              request.orderId === review.orderId &&
              request.evaluationId === review.evaluationId &&
              request.factFingerprint === review.factFingerprint &&
              request.requestedResolution === input.resolution &&
              request.correlationId === input.correlationId
                ? {
                    status: "AUTHORIZED",
                    operatorReference: input.principal.adminId,
                  }
                : {
                    status: "DENIED",
                    reasonCode: "FRAUD_OPERATOR_CONTEXT_MISMATCH",
                  },
          },
        });
        const result = await service.resolveManualReview({
          caseId: review.caseId,
          expectedFactFingerprint: review.factFingerprint,
          resolution: input.resolution,
          correlationId: input.correlationId,
        });
        if (result.status === "DENIED")
          return result.reasonCode === "FRAUD_REVIEW_STALE"
            ? "CONFLICT"
            : "UNAVAILABLE";
        if (result.status === "ALREADY_RESOLVED")
          return result.reviewCase.status === expectedStatus
            ? "REPLAY"
            : "CONFLICT";

        await new PostgresAuditEventRepository(client).append({
          uuid: randomUUID(),
          actor: { type: "ADMIN", id: input.principal.adminId },
          correlationId: input.correlationId,
          entity: { type: "FRAUD_RISK", id: review.caseId },
          environment: "STAGING",
          eventType: "FRAUD_MANUAL_REVIEW_RESOLVED",
          metadata: { orderId: review.orderId, resolution: expectedStatus },
          outcome: "SUCCEEDED",
          reasonCode:
            expectedStatus === "APPROVED"
              ? "FRAUD_REVIEW_APPROVED"
              : "FRAUD_REVIEW_REJECTED",
          timestampUtc: now,
        });
        return "DECIDED";
      });
    } catch (error) {
      return isConcurrentWrite(error) ? "CONFLICT" : "UNAVAILABLE";
    }
  }
}

const isConcurrentWrite = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error.code === "40001" || error.code === "40P01");

const eligibleCase = async (
  database: Queryable,
  reviewId: string,
  lock: boolean,
): Promise<string | null> => {
  const { rows } = await database.query<{ readonly status: string }>(
    `SELECT review.status
     FROM fraud_manual_review_cases review
     JOIN keycore_orders orders ON orders.id = review.order_id
     JOIN price_locks price ON price.id = orders.price_lock_id
     JOIN fraud_risk_evaluations evaluation ON evaluation.id = review.evaluation_id
     WHERE review.id = $1::uuid
       AND review.source = 'FRAUD'
       AND orders.idempotency_key LIKE 'staging:checkout:order:%'
       AND price.tax_policy_version = 'staging-synthetic-tax-v1'
       AND orders.procurement_status = 'NOT_STARTED'
       AND orders.fulfillment_status = 'NOT_STARTED'
       AND orders.risk_status IN ('NOT_EVALUATED', 'REVIEW_REQUIRED')
       AND evaluation.policy_version = $2
       AND evaluation.decision = 'REVIEW'
     ${lock ? "FOR UPDATE OF review, orders" : ""}`,
    [reviewId, fraudRiskPolicyVersion],
  );
  return rows[0]?.status ?? null;
};
