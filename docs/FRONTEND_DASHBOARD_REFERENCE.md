# SafeSpace dashboard and embed references

This note records reference projects and the integration boundary used by the Phase 0 dashboard prototype.

## Open-source projects

- [Remark42](https://github.com/umputun/remark42) is a self-hosted embeddable comment engine with moderation features. It is a useful product and architecture reference for a site that owns its comments; it is not a SafeSpace dependency.
- [giscus](https://github.com/giscus/giscus) embeds GitHub Discussions as a comment system. Its discussions and moderation live in GitHub, so it is useful for studying embed boundaries and not a replacement for a SafeSpace-owned moderation backend.
- [giscus-component](https://github.com/giscus/giscus-component) demonstrates a React wrapper and web component around the giscus iframe. Its wrapper can be styled, while content inside the external iframe has its own styling boundary.

## YouTube integration boundary

- The [YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference) embeds a video player and exposes playback/player events. It does not itself expose the video's native comment moderation workflow.
- The [YouTube Data API commentThreads list method](https://developers.google.com/youtube/v3/docs/commentThreads/list) can list comment threads subject to API authorization and quota rules.
- [Set moderation status](https://developers.google.com/youtube/v3/docs/comments/setModerationStatus) is an authorized channel moderation operation. A product would need an approved OAuth flow and permission handling before it could moderate comments on a channel's behalf.

The UI's Embed Lab previews a YouTube player and a separate, local-only sample discussion. The `.example` widget URL is intentionally reserved and non-deployable. No SafeSpace widget endpoint, backend, YouTube OAuth connection, or native YouTube comment moderation is implemented here. Sample cases and signal values in the moderator dashboard are synthetic; `activation_allowed` remains false.
