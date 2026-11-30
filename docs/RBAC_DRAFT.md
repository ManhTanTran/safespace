# RBAC design for SafeSpace Pages

This document records the product decisions confirmed during the role-design discussion on 2026-11-22. The first local-prototype slice is now implemented; the remaining work is listed below.

## Identity and role scope

A `User` is one person/account. Roles are granted for each SafeSpace `Page` through page membership; there is no single global role on the user. One account may have different roles on different Pages and may hold more than one explicit role on a Page.

The three product roles are:

- **Author**: submits comments to Pages they can access, sees their own comment status, and can appeal a moderation decision once.
- **Moderator**: reviews cases for assigned Pages and records the final moderation decision and reason.
- **Community Admin**: creates and manages Pages, their policies and memberships, and creates/assigns Moderator accounts. Admin does not automatically receive moderation permissions; a separate Moderator membership is required.

The **System Operator** provisions the first Community Admin. This is an operational bootstrap action, not a fourth community role.

## Access matrix

| Operation | Author | Moderator | Community Admin |
| --- | --- | --- | --- |
| Register an account | Self-register | Account created by a Community Admin | First account provisioned by System Operator |
| View published comments on an accessible Page | ALLOW | ALLOW | ALLOW |
| Submit a comment and view its status | Own comments | Only if separately assigned Author | Only if separately assigned Author |
| Join an open Page | Self-join; membership becomes active | By assignment | Manage membership |
| Join a locked Page | Request; wait for Admin approval | By assignment | Approve or reject request |
| Create/edit Page and its community policy | DENY | DENY | ALLOW for managed Pages |
| Invite or assign Page members | DENY | DENY | ALLOW for managed Pages |
| View pending/held comments and moderation queue | DENY | ALLOW for assigned Page | DENY unless separately assigned Moderator |
| Resolve a moderation case | DENY | ALLOW for assigned Page, with reason and audit | DENY unless separately assigned Moderator |
| Export decided YouTube actions for manual handling | DENY | ALLOW for assigned Page; final decisions only | DENY unless separately assigned Moderator |
| Appeal a decision on own comment | ALLOW once per decision | Only if also the comment's Author | Only if also the comment's Author |
| Review an appeal | DENY | ALLOW only as a different Moderator from the original reviewer | DENY unless separately assigned Moderator |

Authorization must be checked by the backend for every protected resource and mutation. Hiding a button in the UI is not authorization.

## Current implementation status

Implemented in the local SQLite prototype:

- One login form returns the user's active Page memberships and roles. Users with more than one role choose which workspace to open.
- Existing Author and Moderator accounts are preserved and receive matching memberships on the seeded demo Pages during startup migration.
- Community Admin can create Pages, set open/locked access, assign existing Authors or Moderators, create Moderator accounts with a one-time temporary password, reset a Moderator password, and review locked-Page join requests.
- Community Admin can update a Page's name, linked YouTube video and access mode; remove Author/Moderator membership; search accounts visible through managed Pages; and see pending join requests or appeals needing assignment.
- Moderators can be assigned to several Pages, with one primary Moderator per Page. Their queue, pipeline, LLM retry, comment feed, and decision endpoint are scoped to assigned Pages.
- Moderator review is split into YouTube Pages and SafeSpace-managed Pages. A moderator without an assigned Page sees no review cases.
- Authors can choose a Page when submitting an internal SafeSpace comment. YouTube comments are associated with a Page when the Page's configured external ID matches the collected video ID; unmatched imports go to the seeded YouTube demo Page.
- Authors can see their comment status, English model/LLM labels, Vietnamese LLM explanation and exact evidence/policy references when available, and the Moderator's final decision explanation. Authors can submit one appeal for their own final decision.
- Authors can read the published discussion on each Page where they have an active Author membership. The feed excludes held, pending, and hidden comments and does not expose model or moderation details for other people's comments.
- Community Admin can import an initial YouTube comment CSV for a YouTube Page. Imports are idempotent and submitted in small batches that wait for capacity in the 100-comment model queue.
- The LLM worker receives the policy text stored on the comment's Page. It may cite only exact policy and comment excerpts; the backend validates both before saving them. Historical comments can be retried to add missing explanation fields.
- An Author can appeal a final decision once. The appeal waits for Community Admin assignment; the assigned reviewer must be a different Moderator and the comment's Author. Appeal review appends a new decision record and preserves the original one.
- Moderators can export only YouTube comments with a final `Hidden` decision as CSV for manual hide/ban work. SafeSpace does not perform platform actions.
- Passwords are stored as one-way scrypt hashes. A Moderator must change a temporary password on first sign-in; a reset invalidates their existing sessions.

Page policy text is provided directly to LLM as bounded context and any returned quotation is validated against the saved policy and exact comment. This is not RAG: no policy or historical-comment retrieval index is used. The Admin Page workspace provides a one-time CSV import flow for YouTube; live collection remains the responsibility of the existing collector extension. The legacy `auth_users.role` column remains for data migration compatibility; authorization now reads Page memberships.

## Page membership and assignment

- A Page can have multiple Moderators, and a Moderator can serve multiple Pages.
- A Page has at most one **primary Moderator** and may have additional **support Moderators**. Membership can remain unassigned during setup; the Community Admin is responsible for resolving unassigned queues.
- Authors can join an open Page directly. A locked Page requires an Admin approval before the Author can submit comments.
- Community Admin membership is scoped to managed Pages. An Admin can moderate only if they also receive a Moderator membership.
- Each Moderator is a separate human account; shared Moderator accounts are not allowed.

## Account lifecycle

- Authors self-register.
- A Community Admin creates an individual Moderator account and gives that person an initial password. The Moderator must change it at first sign-in.
- Admin can see profile, assigned Pages, account status, and password-reset state, and can reset a password. Admin cannot view a current or previously changed password.
- Passwords remain one-way hashed. A reset creates a new temporary password and again requires a change at sign-in.
- One sign-in shows the user's Pages, assigned roles, and corresponding functions.

## Moderation and appeal rules

- A Moderator cannot decide on their own comment.
- Each moderation decision can receive at most one appeal from the Author of that comment.
- An appeal is reviewed by a different Moderator. If no other Moderator is assigned, the appeal stays waiting and the Community Admin is notified to assign another reviewer.
- The appeal creates a new decision record; it does not overwrite the original decision.

## YouTube Page boundary

- A YouTube Page is a SafeSpace Page created by a Community Admin and linked to a YouTube source. Its initial comment data is imported into SafeSpace once and linked to that Page.
- Imported commenters are represented as external identities, not SafeSpace Author accounts.
- Users review and manage the imported comments in SafeSpace. Decisions are stored in SafeSpace; no automatic hide/ban write-back to YouTube is part of this design.
- A Moderator can export only cases with a final decision as a manual aid for hide/ban actions. SafeSpace does not write those actions back to YouTube. YouTube commenters use YouTube's own appeal process.
- A comment an Author writes in SafeSpace on a YouTube Page is internal to SafeSpace; it is not posted publicly to YouTube.
- Other social-platform Pages can be simulated SafeSpace Pages until a separate integration is designed.
