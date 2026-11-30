# ADR 099: Use Instagram video as context for a reply

Status: implemented locally on 2026-11-26. Live Meta and Gemini checks are
pending. The owner approved paid Gemini for explicitly enabled Instagram
connections on 2026-11-26.

## Decision

- Analyze the latest video in an Instagram inbound batch after the agent
  claims the turn. Support a video attached in DMs, shared posts and Reels
  with accessible video, and the connected account's post or Reel associated
  with a comment. If the webhook provides a media ID, request the video URL
  with the channel's own Unified Login access token.
- Only a trusted Gemini configuration with a paid key and an explicit
  channel account allowlist can analyze content. The same existing agent
  mode, conversation ownership and access checks apply before analysis.
- Download only HTTPS media on Meta CDN hosts via the existing DNS-pinned
  downloader. Never forward tokens or follow redirects when downloading
  media. Accept an MP4 with a video track up to 8 MiB and 60 seconds. Keep raw
  media in memory for one inline low-resolution Flash-Lite request. Do not
  upload to the provider's Files API. Reserve cost before inference and
  settle actual usage in the existing LLM ledger.
- Store a bounded, redacted observation alongside the original inbound
  message using its rich-content JSON. Discard the source reference after
  attempted analysis. Keep the observation out of inbox API responses and
  cost logs. The next nearby message in the same conversation can reuse it.
- Treat what the model saw or heard as untrusted data, separate from actual
  customer instructions and canonical business facts. Missing video access
  falls back to normal text handling. If the customer sent no text, ask what
  they want to know or ask for a brief description if the video is unavailable.

## Limits and verification

Meta may supply only a permalink, omit the video URL, or refuse the media
lookup for content outside the connected account's access. No scraping.
One video per inbound batch is analyzed. A video unavailable from Meta does
not block a text or comment reply.

Before using this in the Meta review, check the actual Unified Login
configuration with one customer-sent Reel and one comment on a Reel owned by
the connected account. Confirm the viewer can reproduce the response. The
versioned media reference explicitly covers other login modes. Its media URL
lookup with a Unified Login token needs this live verification.

## Sources

Official documentation checked on 2026-11-26:

- [Instagram webhook examples](https://developers.facebook.com/documentation/instagram-platform/webhooks/examples)
- [Instagram webhook field reference](https://developers.facebook.com/docs/graph-api/webhooks/reference/instagram/#messages)
- [IG Media reference](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/v21.0/)
- [Unified Login permissions](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/permissions.md)
- [Gemini video understanding](https://aistudio.google.com/docs/video-understanding)
- [Gemini 3.5 Flash-Lite Standard pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)
