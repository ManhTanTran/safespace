# RBAC draft — confirm DEC-03 (Architecture v2.0 p.5, p.14)

| Operation | Author | Moderator | Admin |
| --- | --- | --- | --- |
| Submit own comment, check own status | ALLOW | Optional by same capability | Only if also Author |
| View publicly published comments | ALLOW | ALLOW | ALLOW |
| View pending/held comment of another author | DENY | ALLOW for assigned/authorized cases | DENY unless explicitly also Moderator |
| Open moderation queue / case | DENY | ALLOW | DENY unless also Moderator |
| APPROVE / HIDE / FURTHER_REVIEW | DENY | ALLOW + reason + audit | DENY unless also Moderator |
| Submit appeal on own decision | ALLOW | Only if also Author | Only if also Author |
| Resolve appeal | DENY | ALLOW, preferably different reviewer | DENY unless also Moderator |
| Policy/model release config | DENY | READ | ALLOW (separate permission) |

Authorization must be checked by **backend** on every mutation and object-level resource, not inferred from UI. Role mapping here is a suggested policy, not explicitly an exhaustive authorization matrix in the PDF.
