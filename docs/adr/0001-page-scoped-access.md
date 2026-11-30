# Quyền người dùng được cấp theo Page

Status: Proposed
Date: 2026-11-22

SafeSpace uses one account identity per person and grants Author, Moderator, and Community Admin roles through memberships on each Page. A User may have different roles across Pages; a Page may have multiple Moderators, with at most one marked primary. Community Admin manages Pages, policies, and assignments, and receives moderation permissions only through a separate Moderator assignment. This avoids a global role field that cannot represent multi-Page work and avoids binding each Page to one Moderator.

The first Community Admin is provisioned by the system operator. Authors self-register and join open Pages or request access to locked Pages. Community Admin creates individual Moderator accounts with temporary passwords; Moderators must change them at first sign-in. Passwords remain one-way hashed, and Admin can reset but cannot view them.
