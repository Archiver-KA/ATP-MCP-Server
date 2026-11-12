# Authorization Policy Contract

Authorize fixed tool use against validated caller, application, tenant, approved job and verified Root binding. Independently require ATP action/session guards on the trusted execution path. Deny by default.

Model-supplied Root, tenant, action, wallet, price and transaction arguments never authorize anything. Do not derive permission from CAEM `MATERIALIZABLE` or an OAuth scope alone. Test revoked sessions, wrong action and cross-tenant impersonation with zero effects. **UNIMPLEMENTED**.