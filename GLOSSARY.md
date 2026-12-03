# SafeSpace moderation

This context describes people, Pages, comments, and human review in SafeSpace.

## People and Pages

**User**:
A person with one SafeSpace account. Their permissions come from their memberships on Pages.
_Avoid_: Account role when referring to a global role field

**Author**:
A User who can submit comments to a Page they are allowed to access and appeal a decision on their own comment.
_Avoid_: External commenter

**Moderator**:
A User assigned to review moderation cases for one or more Pages.
_Avoid_: Reviewer when referring to the product role

**Community Admin**:
A User who manages assigned Pages, their policies, and Page memberships. This role does not include moderation decisions unless the User is separately assigned as a Moderator.
_Avoid_: Global Admin

**Page**:
A moderation space managed in SafeSpace. A Page can host internal comments or represent an external source such as a YouTube channel or video.
_Avoid_: The external platform itself

**Page membership**:
A User's role and access state on one Page. A User may have memberships on multiple Pages and may hold separate roles on the same Page.
_Avoid_: Global role

**External commenter**:
A person identified by an imported platform comment who does not have a SafeSpace account.
_Avoid_: Author

## Moderation

**Moderation case**:
A comment routed to a human for review.
_Avoid_: Model label

**Moderation decision**:
The recorded action and reason chosen by a Moderator. Model and LLM outputs are evidence for review, not moderation decisions.
_Avoid_: AI decision

**Appeal**:
A request from an Author to review one moderation decision on their own comment. A hidden comment can be appealed once.
_Avoid_: Retry
