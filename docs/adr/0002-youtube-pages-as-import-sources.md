# YouTube là Page SafeSpace có dữ liệu nhập ban đầu

Status: Proposed
Date: 2026-11-22

SafeSpace represents a YouTube source as a Page created and managed inside SafeSpace, linked to an external channel or video. Its initial comments are imported once into SafeSpace and processed through the normal model, LLM, and Moderator pipeline. Imported commenter identities remain external identities, not SafeSpace accounts. SafeSpace stores moderation decisions and can export final decisions to help a Moderator perform hide/ban actions manually; it does not write those actions back to YouTube. Comments submitted inside SafeSpace remain internal to SafeSpace.

This keeps Page access, queue assignment, audit, and moderation decisions under SafeSpace control while leaving live synchronization and platform write-back as separate integration work.
