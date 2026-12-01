# ADR 101: Describe customer photos with paid Gemini

Status: implemented on 2026-12-01 (Instagram and Telegram). Off until
`IMAGE_ANALYSIS_ENABLED=true` and a paid Gemini key are set on the server.
(ADR 100 is reserved for the paused channels-connect work.)

## Context

A photo without text was ignored on both channels: the bot did not answer
and Telegram did not even store the message. Customers of shops and
furniture sellers often send a photo and ask "do you have this?".

## Decision

- The owner approved (2026-12-01) sending customer photos to paid Gemini
  3.5 Flash-Lite at **medium** resolution. Paid tier: the pricing page says
  content is not used to improve Google's products (free tier: it is).
- Instagram: an `image` attachment on a Meta CDN host is stored like a video
  (ADR 099 record with `media: image`), fetched with the SSRF-guarded
  downloader. Telegram: `Message.photo` (largest size up to 1,600 px and
  5 MiB) with its caption, fetched with `getFile` and the channel's own bot.
- One photo per turn, sent inline (no Files API), JPEG/PNG/WebP/HEIC/HEIF;
  the type is read from the bytes when the server sends none.
- The same analyzer as ADR 099: cost reserved before the call, settled in the
  LLM ledger as `image:<message id>` (`analyze_media`), output redacted,
  stored as a short observation on the message; the photo is not stored.
- The observation reaches the turn as untrusted context. It may identify the
  item the customer means; prices, availability and other facts still come
  only from tools. Without analysis the model is told the photo was not seen
  and asks the customer to describe it.
- The inbox shows a "Photo" label, never the image or the observation.

## Cost (checked 2026-12-01)

[Media resolution](https://ai.google.dev/gemini-api/docs/media-resolution):
Gemini 3/4 image at `medium` is about 560 tokens.
[Pricing](https://ai.google.dev/gemini-api/docs/pricing): Flash-Lite input
$0.30 per 1M tokens (text/image/video/audio), output $2.50. About $0.0005 per
photo with a short description (estimate; measure on staging).

## Not done

Telegram Business and Messenger photos, several photos in one turn, showing
the photo to operators, and a live check (needs the paid Gemini key).
