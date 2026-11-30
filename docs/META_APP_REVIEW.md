# Meta App Review for public Messenger and Instagram onboarding

Checked against Meta documentation on 2026-11-26. Review status, approval,
and a live connection from a non-role account have not been verified.

## Review scope for direct messages and comments

Tezda already has Facebook Login for Business for Messenger and Instagram
Unified Login. Both use the Meta login configuration selected by `config_id`.
Keep the review request and the login configurations aligned. Removing a
permission from the review draft alone does not remove it from a login flow.

| Permission | Suggested App Review description |
| --- | --- |
| `pages_show_list` | During Messenger setup, Tezda reads the Pages shared by the signed-in business user and identifies the single Page selected for this workspace. The Pages are used only to complete the connection. |
| `pages_manage_metadata` | When an administrator enables Messenger, Tezda subscribes the selected Page to Messenger webhook events so messages can reach that workspace’s inbox. |
| `pages_messaging` | Tezda receives customer-initiated messages sent to the connected Facebook Page. An authorized operator can read and reply to the conversation from the workspace inbox. |
| `instagram_basic` | Tezda uses Instagram Unified Login to identify the professional account shared by the business user. It reads the account ID and username to show which account is connected. |
| `instagram_manage_messages` | Tezda receives customer-initiated direct messages for the connected Instagram professional account and sends replies from the workspace inbox. |
| `instagram_manage_comments` | When a business enables comment replies for its connected account, Tezda reads eligible comments on that account's posts and can post a short public reply. The supported flow also sends a private reply to an eligible commenter. Include this permission in the submission once the reviewer can reproduce the flow. |

Keep `instagram_manage_comments` in the Instagram configuration for the
opt-in comment reply test. Before submission, demonstrate a comment from
another user, the public reply and the private message using a real account
connected through Unified Login. The Page-token private-reply guide lists
Human Agent among that flow's prerequisites. Meta's changelog says private
replies are sent without the `HUMAN_AGENT` tag. Verify the Unified Login
flow itself before adding it to the review.

### Leave out of this review unless the matching feature is ready

| Permission or feature | When to request it |
| --- | --- |
| Human Agent | An operator writes and sends a support reply outside the standard messaging window, up to seven days after the customer's message. Tezda's current send path does not use the extended window. |
| `instagram_content_publish` | Tezda publishes new posts, Reels, stories or carousels. Reading existing media uses different permissions. |
| `instagram_manage_insights` | Tezda reads metrics such as views, reach or engagement. |
| `instagram_manage_events` | Tezda creates or manages Instagram events. |
| `pages_manage_ads`, `leads_retrieval` | Tezda manages Page ads or imports submissions from Meta Lead Ads forms, respectively. |
| `business_management` | The workflow manages the business portfolio or uses the Unified Login token management API. The verified staging token currently has no scheduled expiration. |
| `pages_read_engagement` | The selected configuration or an actual Page or media endpoint requires it. The Unified Login webhook table for `messages` and `comments` does not list it. |

Keep the default `public_profile` if required by Facebook Login. Removing a
request in **New requests** edits the current submission. Review the
separate use-case and login configuration before changing a live connection.

### Posts and Reels

The Unified Login permission list documents `instagram_basic` for reading
the connected account's profile and media. For media shared in DMs, Meta
documents `ig_post` and `ig_reel` attachments. An attachment can include
metadata and a URL. Verify actual media availability for the source being
demonstrated. The media reference says that the video URL can be omitted for
copyrighted content.

Video analysis is implemented for explicitly enabled connections
([ADR 099](adr/099-instagram-video-analysis.md)). Validate the actual media
lookup and reply on the connected test account before representing it in the
review. Demonstrate a Reel shared in a DM and a comment on an owned Reel.

## Owner dashboard and test plan

1. Confirm that the Meta app belongs to a verified business portfolio. The
   separate Tech Provider **Access Verification** process was retired. Meta's
   **Business Verification** and **App Review** still apply.
2. Configure the exact OAuth callback URLs for the reviewer-accessible Tezda
   deployment. Confirm the public `/privacy` and `/data-deletion` pages match
   the deployment and business details shared with Meta. Keep the existing
   webhook callbacks and role controls. Use the Meta-compatible configuration
   for each channel and request only the assets needed for that setup.
   For Messenger, match the Facebook Login for Business User Access Token
   configuration to `FACEBOOK_LOGIN_CONFIG_ID`, with
   `FACEBOOK_OAUTH_REDIRECT_URI` ending in `/channels/facebook/callback`.
   At the app level, subscribe the Page object to `messages` and
   `message_echoes` with the `/webhooks/facebook` callback. Enabling a Page
   in Tezda subscribes that specific Page to both fields.
3. Record an English-language walkthrough for each permission. Sign in to a
   dedicated Tezda test workspace, open **Channels**, choose **Continue with
   Facebook** or **Continue with Instagram**, approve the permissions and select
   one Page or professional account. Show that the selected account appears,
   enable it, then send a new message from a second account and reply in the
   Tezda inbox. Map each permission to the relevant part of the recording.
   Supply only dedicated reviewer access via Meta's verification details.
4. Obtain **Advanced Access** for the needed permissions. Use **Live** mode
   where the dashboard requires it, including Instagram Unified Login.
5. In a separate workspace, repeat OAuth, enable, inbound message and reply
   with a business user who has no role on the Tezda Meta app. The user still
   needs access to their own Page or Instagram business assets and permission
   to manage channels in their Tezda workspace.
6. Disconnect the Messenger Page in Tezda. Confirm that existing conversations
   stay visible and a new message does not reach the inbox. Reconnect and
   enable the same Page, then confirm that new messages reach the inbox again.

Setup references in this repo: [Instagram Unified Login](INSTAGRAM_SETUP.md)
and [Messenger ADR](adr/040-facebook-messenger-channel.md).

Official references checked 2026-11-26: [Meta App Review](https://developers.facebook.com/docs/resp-plat-initiatives/app-review/introduction),
[Business Verification](https://developers.facebook.com/documentation/development/release/business-verification),
[Access Verification retirement](https://developers.facebook.com/documentation/development/release/access-verification),
[Messenger setup](https://developers.facebook.com/documentation/business-messaging/messenger-platform/get-started),
[Page webhooks](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages),
[Instagram Unified Login setup](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started),
[Instagram client eligibility](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/eligibility-and-troubleshooting),
[Instagram review](https://developers.facebook.com/documentation/instagram-platform/app-review),
[Unified Login permissions](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/permissions.md),
[Instagram webhook permissions](https://developers.facebook.com/documentation/instagram-platform/webhooks/fields),
[private replies](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/private-replies),
[Instagram Messaging changelog](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog/),
and [IG Media reference](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/v21.0/).
