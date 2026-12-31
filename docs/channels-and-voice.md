# Voice, Telegram and Messenger

[Back to the README](../README.md)

## Voice

A recording is WebM, MP4, Ogg or WAV and at most 1 MB. The type is read from its first bytes.

1. `gemini-transcribe-1` writes down what was said. The customer chooses Bengali or English. When it fails, its free limit is used up, or it writes Bengali in Latin letters, `gemini-3.5-flash-lite` does it.
2. `POST /chat/transcript` returns the text for the message box and saves nothing.
3. `POST /chat/voice-messages` saves the recording with its text. The agent answers the text, so every check in [How a question is answered](answering.md) applies.
4. Only the customer of that chat and the business can play a recording. It is deleted after 30 days; the text stays.

## Live words

`POST /chat/live-voice` gives the browser a key for one session with `gemini-transcribe-live-1`. The browser sends its sound straight to Google, and the words appear while the customer speaks. The key is locked to this model, must be used within a minute and ends after two. The secret API key never leaves the server. When this fails, the recording is turned into text as above.

## Telegram and Messenger

The owner enters the token of a bot, or the access token of a Facebook Page with the secret of the Meta app. The keys are encrypted with AES-256-GCM before they are saved, and no response contains them.

1. A webhook is accepted only with the secret that Telegram repeats, or with Meta's signature of the body.
2. The message is saved once per event id and confirmed at once, because an answer takes longer than the channels wait.
3. A runner in the API answers up to three customers at the same time, and the messages of one customer in order. A message that a stopped server left behind is found again.
4. The agent, its limits and its checks are the same as on the website. The quotes stand below the answer as text. Instead of a form, the customer types the email or phone number. Backend code reads it, so it is neither saved in the conversation nor sent to Gemini.

A Telegram bot answers only people who opened it with the owner's invitation link, because Telegram does not tell in which country someone is. A Meta app that is not published answers only people with a role in it. `PUBLIC_URL` is the address for the webhooks. Changing `JWT_SECRET` makes the saved keys unreadable, so the channels must be connected again.
