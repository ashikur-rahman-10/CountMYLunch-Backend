/**
 * createAuditService
 *
 * Every admin action that changes access, money, or configuration must
 * call recordAudit() so there's a durable trail of who did what and
 * when (spec section 40). This is intentionally a thin wrapper -- it
 * never throws into the caller's flow; a failed audit write is logged
 * to the console but does not roll back the underlying action, since
 * losing an audit entry is bad but should never be allowed to corrupt
 * or block a real business transaction that already succeeded.
 */
function createAuditService(auditLogCollection) {
    async function recordAudit({
        action,
        entityType,
        entityId,
        oldData,
        newData,
        performedBy,
        req,
    }) {
        try {
            await auditLogCollection.insertOne({
                action,
                entityType,
                entityId: entityId ? String(entityId) : null,
                oldData: oldData ?? null,
                newData: newData ?? null,
                performedBy,
                ip: req?.ip || req?.headers?.["x-forwarded-for"] || null,
                timestamp: new Date(),
            });
        } catch (error) {
            console.error("Failed to write audit log:", error);
        }
    }

    return { recordAudit };
}

module.exports = { createAuditService };
