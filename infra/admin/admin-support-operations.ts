import type {
  AdminPrincipal,
  AdminSupportActor,
  AdminSupportOperationsPort,
  AuditEventPort,
  SupportCaseRepository,
  SupportOperatorAuthorityPort,
} from "../../packages/platform/src/contracts.js";
import { SupportCaseService } from "../../packages/platform/src/support/support-cases.js";
import type { AuditEvent } from "../../packages/platform/src/domain/audit.js";
import { hasAdminCapability } from "../../packages/platform/src/admin/admin-orders.js";

export class AdminSupportOperations implements AdminSupportOperationsPort {
  public constructor(
    private readonly repository: SupportCaseRepository,
    private readonly audit: AuditEventPort,
    private readonly environment: AuditEvent["environment"],
    private readonly findOperators: (
      ids: readonly string[],
    ) => Promise<readonly AdminSupportActor[]>,
  ) {}

  public async detail(
    input: Parameters<AdminSupportOperationsPort["detail"]>[0],
  ) {
    if (!hasAdminCapability(input.principal, "SUPPORT_VIEW")) return null;
    const detail = await this.repository.findCaseById(input.caseId);
    if (!detail) return null;
    const ids = [
      ...new Set(
        detail.events
          .filter((event) => event.actorType === "OPERATOR")
          .map((event) => event.actorReference),
      ),
    ];
    return {
      ...detail,
      operators: ids.length ? await this.findOperators(ids) : [],
    };
  }

  public addNote(input: Parameters<AdminSupportOperationsPort["addNote"]>[0]) {
    return this.service(input.principal).addOperatorNote(input);
  }

  public create(input: Parameters<AdminSupportOperationsPort["create"]>[0]) {
    return this.service(input.principal).createOperatorCase(input);
  }

  public changePriority(
    input: Parameters<AdminSupportOperationsPort["changePriority"]>[0],
  ) {
    return this.service(input.principal).changePriority(input);
  }

  public transition(
    input: Parameters<AdminSupportOperationsPort["transition"]>[0],
  ) {
    return this.service(input.principal).transitionCase(input);
  }

  private service(principal: AdminPrincipal): SupportCaseService {
    return new SupportCaseService({
      audit: this.audit,
      environment: this.environment,
      operatorAuthority: new PrincipalSupportAuthority(principal),
      repository: this.repository,
    });
  }
}

class PrincipalSupportAuthority implements SupportOperatorAuthorityPort {
  public constructor(private readonly principal: AdminPrincipal) {}

  public async authorize() {
    return hasAdminCapability(this.principal, "SUPPORT_MANAGE")
      ? {
          operatorReference: this.principal.adminId,
          status: "AUTHORIZED" as const,
        }
      : { status: "DENIED" as const };
  }
}
