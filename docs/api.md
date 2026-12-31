# API reference

[Back to the README](../README.md)

Every route of the API and the lowest role that may use it. A manager may do all that support staff may do, and the owner may do everything. The full contract with request and response bodies is [`openapi.json`](../openapi.json). "Chat token" is what the widget gets from `POST /api/v1/chat`.

## Server

| Method | Path             | Lowest role | What it does                               |
| ------ | ---------------- | ----------- | ------------------------------------------ |
| `GET`  | `/health`        | Public      | Is the server process running?             |
| `GET`  | `/api/v1/status` | Public      | Are the services behind the API reachable? |

## Accounts

| Method | Path                       | Lowest role    | What it does                                                          |
| ------ | -------------------------- | -------------- | --------------------------------------------------------------------- |
| `POST` | `/api/v1/auth/signup`      | Public         | Create a business and its owner, and log in                           |
| `POST` | `/api/v1/auth/login`       | Public         | Log in                                                                |
| `POST` | `/api/v1/auth/google`      | Public         | Log in with Google, or create a business when `businessName` is given |
| `POST` | `/api/v1/auth/google/link` | Staff          | Connect Google to the logged-in account                               |
| `POST` | `/api/v1/auth/refresh`     | Refresh cookie | Get a new access token with the refresh cookie                        |
| `POST` | `/api/v1/auth/logout`      | Refresh cookie | End this login                                                        |
| `GET`  | `/api/v1/me`               | Staff          | The logged-in user and business                                       |
| `POST` | `/api/v1/auth/invitation`  | Public         | What an invitation link stands for                                    |
| `POST` | `/api/v1/auth/join`        | Public         | Create a login in the business that sent the invitation               |
| `POST` | `/api/v1/auth/google/join` | Public         | The same with a Google account                                        |

## Team

| Method   | Path                            | Lowest role | What it does                                                        |
| -------- | ------------------------------- | ----------- | ------------------------------------------------------------------- |
| `GET`    | `/api/v1/team`                  | Owner       | Who can open the dashboard, and who is invited. Only for the owner. |
| `POST`   | `/api/v1/team/invitations`      | Owner       | Make a link that lets one person join. It works once, for 7 days.   |
| `DELETE` | `/api/v1/team/invitations/{id}` | Owner       | Make a link useless                                                 |
| `PATCH`  | `/api/v1/team/members/{id}`     | Owner       | Give a member another role. It works at once.                       |
| `DELETE` | `/api/v1/team/members/{id}`     | Owner       | Remove a member, who is logged out at once                          |

## Business data

| Method   | Path                      | Lowest role | What it does                                                             |
| -------- | ------------------------- | ----------- | ------------------------------------------------------------------------ |
| `DELETE` | `/api/v1/business`        | Owner       | Delete the account and everything that belongs to the business, for good |
| `GET`    | `/api/v1/business/export` | Owner       | Everything the app knows about the business, as a JSON file              |

## Documents

| Method   | Path                           | Lowest role | What it does                                             |
| -------- | ------------------------------ | ----------- | -------------------------------------------------------- |
| `GET`    | `/api/v1/documents`            | Manager     | All documents of the business, newest first              |
| `POST`   | `/api/v1/documents`            | Manager     | Upload a PDF, TXT, Markdown or CSV file of at most 10 MB |
| `DELETE` | `/api/v1/documents/{id}`       | Manager     | Delete a document and its text                           |
| `POST`   | `/api/v1/documents/{id}/retry` | Manager     | Try a failed document again                              |

## Teaching

| Method   | Path                              | Lowest role | What it does                                                  |
| -------- | --------------------------------- | ----------- | ------------------------------------------------------------- |
| `GET`    | `/api/v1/teaching`                | Manager     | What the agent could not answer, and what the owner taught it |
| `POST`   | `/api/v1/teaching/answers`        | Manager     | Teach the agent an answer                                     |
| `PUT`    | `/api/v1/teaching/answers/{id}`   | Manager     | Change an answer. It gets a new id.                           |
| `DELETE` | `/api/v1/teaching/answers/{id}`   | Manager     | Delete an answer                                              |
| `DELETE` | `/api/v1/teaching/questions/{id}` | Manager     | Take an unanswered question off the list                      |

## Conversations

| Method   | Path                                                      | Lowest role | What it does                                                                 |
| -------- | --------------------------------------------------------- | ----------- | ---------------------------------------------------------------------------- |
| `GET`    | `/api/v1/conversations`                                   | Staff       | Conversations with customers, newest first, 30 at a time                     |
| `GET`    | `/api/v1/conversations/{id}`                              | Staff       | One conversation with its messages and sources                               |
| `PATCH`  | `/api/v1/conversations/{id}`                              | Staff       | Close or open a conversation, or pause the agent in it                       |
| `DELETE` | `/api/v1/conversations/{id}`                              | Manager     | Delete a conversation with its messages, files and tickets. Orders stay.     |
| `POST`   | `/api/v1/conversations/{id}/messages`                     | Staff       | Write to the customer as a person. The agent is quiet for the next 24 hours. |
| `GET`    | `/api/v1/conversations/{id}/messages/{messageId}/voice`   | Staff       | What a customer recorded. It is deleted after 30 days.                       |
| `GET`    | `/api/v1/conversations/{id}/messages/{messageId}/picture` | Staff       | A picture that a customer sent. It is deleted after 30 days.                 |

## Tickets

| Method  | Path                   | Lowest role | What it does                                      |
| ------- | ---------------------- | ----------- | ------------------------------------------------- |
| `GET`   | `/api/v1/tickets`      | Staff       | Requests of customers, newest first, 30 at a time |
| `PATCH` | `/api/v1/tickets/{id}` | Staff       | Close a ticket or open it again                   |

## Orders and products

| Method   | Path                         | Lowest role | What it does                                                               |
| -------- | ---------------------------- | ----------- | -------------------------------------------------------------------------- |
| `GET`    | `/api/v1/orders`             | Staff       | The newest orders of the business, 100 at most                             |
| `GET`    | `/api/v1/orders/csv`         | Manager     | The orders as a CSV file for a spreadsheet                                 |
| `POST`   | `/api/v1/orders/csv`         | Manager     | Add and change orders from a CSV file. Rows with a problem are left out.   |
| `GET`    | `/api/v1/shop/products/csv`  | Manager     | The products as a CSV file for a spreadsheet                               |
| `POST`   | `/api/v1/shop/products/csv`  | Manager     | Add and change products from a CSV file. Rows with a problem are left out. |
| `POST`   | `/api/v1/orders/demo`        | Manager     | Add a few invented orders to try the order check                           |
| `PATCH`  | `/api/v1/orders/{id}`        | Staff       | Change the state of an order, or the day it arrives                        |
| `GET`    | `/api/v1/shop`               | Manager     | Products, delivery, and whether customers can order in the chat            |
| `PUT`    | `/api/v1/shop`               | Manager     | Turn orders in the chat on or off, and set the delivery                    |
| `POST`   | `/api/v1/shop/products`      | Manager     | Add a product                                                              |
| `PUT`    | `/api/v1/shop/products/{id}` | Manager     | Change a product                                                           |
| `DELETE` | `/api/v1/shop/products/{id}` | Manager     | Delete a product. Orders stay as they are.                                 |

## Reports and usage

| Method | Path             | Lowest role | What it does                                            |
| ------ | ---------------- | ----------- | ------------------------------------------------------- |
| `GET`  | `/api/v1/report` | Manager     | How well the agent works, with the ratings of customers |
| `GET`  | `/api/v1/usage`  | Manager     | Answers, tokens and limits of the business              |

## Notifications

| Method   | Path                    | Lowest role | What it does                                                       |
| -------- | ----------------------- | ----------- | ------------------------------------------------------------------ |
| `GET`    | `/api/v1/notifications` | Staff       | The key that a browser needs to subscribe to notifications         |
| `POST`   | `/api/v1/notifications` | Staff       | Send notifications to this browser, starting with one that says so |
| `DELETE` | `/api/v1/notifications` | Staff       | Stop notifications to this browser                                 |

## Channels

| Method   | Path                         | Lowest role | What it does                                                                 |
| -------- | ---------------------------- | ----------- | ---------------------------------------------------------------------------- |
| `GET`    | `/api/v1/channels`           | Owner       | The Telegram bots and Facebook Pages of the business                         |
| `POST`   | `/api/v1/channels/telegram`  | Owner       | Connect a Telegram bot with its token                                        |
| `POST`   | `/api/v1/channels/messenger` | Owner       | Connect a Facebook Page with its access token and the secret of the Meta app |
| `DELETE` | `/api/v1/channels/{id}`      | Owner       | Disconnect a channel and delete its keys. Its conversations stay.            |

## Chat widget

| Method   | Path                                 | Lowest role | What it does                                                          |
| -------- | ------------------------------------ | ----------- | --------------------------------------------------------------------- |
| `GET`    | `/api/v1/widget-settings`            | Manager     | The chat widget of the business. It is created on the first request.  |
| `PUT`    | `/api/v1/widget-settings`            | Manager     | Change the chat widget                                                |
| `POST`   | `/api/v1/chat`                       | Public      | Start a chat with the public key of a widget                          |
| `GET`    | `/api/v1/chat/messages`              | Chat token  | The messages of this chat                                             |
| `POST`   | `/api/v1/chat/messages`              | Chat token  | Send a message and wait for the answer. This can take up to a minute. |
| `DELETE` | `/api/v1/chat/messages`              | Chat token  | Delete everything that the customer wrote in this chat. Orders stay.  |
| `POST`   | `/api/v1/chat/live-voice`            | Chat token  | Open a session in which words appear while the customer speaks        |
| `POST`   | `/api/v1/chat/transcript`            | Chat token  | Turn a recording into text for the message box. Nothing is saved.     |
| `POST`   | `/api/v1/chat/voice-messages`        | Chat token  | Send a recording as a message and wait for the answer                 |
| `POST`   | `/api/v1/chat/pictures`              | Chat token  | Send a picture as a message and wait for the answer                   |
| `GET`    | `/api/v1/chat/messages/{id}/picture` | Chat token  | A picture of this chat. It is deleted after 30 days.                  |
| `GET`    | `/api/v1/chat/messages/{id}/voice`   | Chat token  | A recording of this chat. It is deleted after 30 days.                |
| `POST`   | `/api/v1/chat/order`                 | Chat token  | Show an order to the customer who placed it                           |
| `PUT`    | `/api/v1/chat/rating`                | Chat token  | Give the chat 1 to 5 stars, or change them                            |
| `GET`    | `/api/v1/chat/shop`                  | Chat token  | What a customer can order in this chat                                |
| `POST`   | `/api/v1/chat/purchase`              | Chat token  | Order products, and pay in cash on delivery                           |
| `POST`   | `/api/v1/chat/ticket`                | Chat token  | Send a request to the team                                            |

## Not in the contract

The frontend does not call these through the typed client.

| Method | Path                              | What it does                                           |
| ------ | --------------------------------- | ------------------------------------------------------ |
| `GET`  | `/api/v1/wake`                    | Wakes the free server before a customer opens the chat |
| `POST` | `/api/v1/webhooks/telegram/{id}`  | Receives messages from Telegram                        |
| `GET`  | `/api/v1/webhooks/messenger/{id}` | Lets Meta verify the webhook                           |
| `POST` | `/api/v1/webhooks/messenger/{id}` | Receives messages from Messenger                       |
