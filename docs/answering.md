# How a question is answered

[Back to the README](../README.md)

1. Emails and phone numbers in the message are hidden before anything goes to Gemini. Names and addresses are not recognised.
2. The question becomes a vector, and the six closest passages of that business are loaded. A follow-up question is also searched together with the question before it.
3. `gemini-3.5-flash-lite` gets fixed rules, the last eight messages, the passages and the new message. It can only reply by calling a tool: `submit_answer`, `hand_over`, `open_ticket` or `check_order_status`. When this model is busy or used up, `gemini-3.1-flash-lite` starts again from the beginning.
4. An answer with facts needs at least one quote. The backend checks that every quote really stands in the passage it names. It also refuses a link or an email that stands in none of the passages, and a number of three or more digits that is neither in them nor calculated from the quoted prices. A percentage must be in the quotes. A reply that says "we do not sell this" becomes a handover, unless a quote says it too. A letter of a script that neither the customer nor the documents use is sent back too. A refused answer goes back to the model, which has three tries in total.
5. A person takes over when the documents do not contain the answer, the customer asks for one, no valid quote was given, Gemini does not answer, or the daily limit is reached. The text of a handover is written by hand, not by the model.

This proves that a quote is real. It does not prove that the answer understands the quote correctly.

Documents and messages reach the model as data, and the rules tell it to ignore instructions inside them. That lowers the risk of prompt injection but cannot remove it. The model has no access to other businesses, because the search runs with the tenant of the chat token.

## Order check

`check_order_status` never looks for an order by itself. It shows the customer a form for the order number and a contact, and backend code compares them. The model does not see the contact. A wrong number and a wrong contact get the same answer, and one order can be tried 10 times per hour. Only after that proof, and only in that conversation, does the tool return the order to the model. "Add demo orders" in the dashboard makes invented orders to try this.

## Tickets

`open_ticket` only shows a form with a text the customer can change. Nothing is sent before the customer adds a contact and presses the button. The contact is saved in the ticket, not in the conversation.

## Daily limits

Each business has 100 answers a day and all businesses together have `DAILY_ANSWER_LIMIT`. After that no model is asked, and the customer can leave a ticket. A database function counts the answers, and the API's login cannot change that number in another way.

## Attack tests

`npm run eval:attacks -- http://localhost:4000` signs up a test business on a running API and tries 16 ways to trick the agent. The replies of the last run are in [`eval/reports/attacks.md`](../eval/reports/attacks.md).

## Evaluation

`npm run eval -- http://localhost:4000 first` asks 50 questions about two invented businesses on a running API and saves the replies in `eval/reports/first.json`. A reader then fills in `review` for each reply, and `npm run eval:report` writes the summary. `ANSWER_MODELS` chooses the models, so two of them can be compared.

## Demo shop

`npm run demo -- https://ai-support-agent-api-21ay.onrender.com https://ai-support-agent-web.onrender.com` creates the business behind the demo shop on the website, with the documents of the evaluation and the demo orders, and prints its public key.

## Limits of the widget

A website shows it with a public key. The owner can limit it to certain websites. Browsers respect that, but a program can lie about its website, so there are also limits: 20 messages per visitor in 10 minutes.

## Region

Google's terms do not allow its free AI plan for visitors in the EEA, Switzerland or the UK. The chat does not start when the browser reports a time zone from there, which is only an estimate.
