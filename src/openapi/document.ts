import { z } from 'zod';
import {
  accountSchema,
  googleJoinSchema,
  googleLinkSchema,
  googleLoginSchema,
  invitationInfoSchema,
  invitationQuerySchema,
  joinSchema,
  loginSchema,
  sessionSchema,
  signupSchema,
} from '../auth/schemas.js';
import { importResultSchema } from '../csv/schemas.js';
import { deleteBusinessSchema } from '../business/schemas.js';
import {
  channelListSchema,
  channelSchema,
  connectMessengerSchema,
  connectTelegramSchema,
} from '../channels/schemas.js';
import {
  changeConversationSchema,
  chatSchema,
  chatStartedSchema,
  messageSchema,
  sentVoiceSchema,
  transcriptSchema,
  liveVoiceSchema,
  conversationDetailSchema,
  conversationListSchema,
  checkOrderFormSchema,
  sendMessageSchema,
  sentMessageSchema,
  startChatSchema,
  rateChatSchema,
  ticketFormSchema,
} from '../chat/schemas.js';
import {
  notificationKeySchema,
  subscribeSchema,
  unsubscribeSchema,
} from '../notifications/schemas.js';
import { unusableFileCodes } from '../documents/problems.js';
import { documentListSchema, documentSchema } from '../documents/schemas.js';
import { errorSchema } from '../http/errors.js';
import { healthSchema, statusSchema } from '../http/status.js';
import { changeOrderSchema, orderListSchema } from '../orders/schemas.js';
import { reportSchema } from '../reports/schemas.js';
import {
  productInputSchema,
  productSchema,
  purchaseSchema,
  shopSchema,
  shopSettingsSchema,
} from '../shop/schemas.js';
import {
  taughtAnswerSchema,
  teachingSchema,
  teachQuestionSchema,
  teachSchema,
} from '../teaching/schemas.js';
import {
  changeMemberSchema,
  inviteSchema,
  newInvitationSchema,
  teamSchema,
} from '../team/schemas.js';
import { changeTicketSchema, ticketListSchema } from '../tickets/schemas.js';
import { usageSchema } from '../usage/schemas.js';
import { changeWidgetSchema, widgetSettingsSchema } from '../widget/schemas.js';

function toBody(schema: z.ZodType, io: 'input' | 'output') {
  const body = z.toJSONSchema(schema, { io });
  delete body.$schema;
  return { 'application/json': { schema: body } };
}

const json = (schema: z.ZodType, description: string) => ({
  description,
  content: toBody(schema, 'output'),
});
const input = (schema: z.ZodType) => ({ required: true, content: toBody(schema, 'input') });
const error = (description: string) => json(errorSchema, description);

const accessToken = [{ accessToken: [] }];
const chatToken = [{ chatToken: [] }];
const pathId = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
const binary = { schema: { type: 'string', format: 'binary' } };
const recording = {
  required: true,
  description: 'WebM, MP4, Ogg or WAV, up to 1 MB',
  content: { 'application/octet-stream': binary },
};
const spokenLanguage = {
  name: 'language',
  in: 'query',
  schema: { type: 'string', enum: ['bn', 'en'] },
};
const audio = { description: 'The recording', content: { 'audio/*': binary } };
const image = { description: 'The picture', content: { 'image/*': binary } };
const refreshCookie = [{ refreshCookie: [] }];

const voiceErrors = {
  401: error('`chat_expired`'),
  413: error('`voice_too_long`'),
  415: error('`voice_wrong_type`'),
  422: error('`voice_unclear`: no words could be heard'),
  429: error('Too many messages'),
  503: error('`voice_unavailable` or `chat_unavailable`'),
};

const ownerErrors = {
  401: error('Not logged in'),
  403: error('`not_allowed`: only the owner may do this'),
};

const joinResponses = {
  201: json(sessionSchema, 'Joined and logged in'),
  400: error('A field is missing or wrong, or `google_login_invalid`'),
  404: error('`invitation_invalid`: used already, or too old'),
  409: error('`email_taken`: this email already has an account'),
  429: error('Too many attempts'),
};

const channelResponses = {
  201: json(channelSchema, 'Connected'),
  400: error('A field is wrong, or `channel_refused`: the channel did not accept the keys'),
  401: error('Not logged in'),
  409: error('`channel_in_use` by another business'),
  429: error('Too many attempts'),
  502: error('`channel_not_reachable`'),
  503: error('`channels_unavailable`: the server has no public address'),
};

/** A list that the owner can take to a spreadsheet and back. */
const csvPaths = (path: string, tag: string, list: string) => ({
  [`${path}/csv`]: {
    get: {
      operationId: `export${tag}`,
      summary: `The ${list} as a CSV file for a spreadsheet`,
      security: accessToken,
      responses: {
        200: { description: 'The file', content: { 'text/csv': { schema: { type: 'string' } } } },
        401: error('Not logged in'),
      },
    },
    post: {
      operationId: `import${tag}`,
      summary: `Add and change ${list} from a CSV file. Rows with a problem are left out.`,
      security: accessToken,
      parameters: [
        {
          name: 'check',
          in: 'query',
          description: '`true` only says what would happen, and saves nothing',
          schema: { type: 'string', enum: ['true', 'false'] },
        },
      ],
      requestBody: { required: true, content: { 'application/octet-stream': binary } },
      responses: {
        200: json(importResultSchema, 'What was saved, and what was left out'),
        401: error('Not logged in'),
        413: error('`csv_too_large`: more than 1 MB'),
        422: error('The file is not readable, has too many rows, or a column is missing'),
      },
    },
  },
});

/** Describes the public API. The frontend generates its types from this. */
export const openApiDocument = {
  openapi: '3.1.0',
  info: { title: 'AI Support Agent API', version: '1' },
  paths: {
    '/health': {
      get: {
        operationId: 'getHealth',
        summary: 'Is the server process running?',
        responses: { 200: json(healthSchema, 'The server is running') },
      },
    },
    '/api/v1/status': {
      get: {
        operationId: 'getStatus',
        summary: 'Are the services behind the API reachable?',
        responses: {
          200: json(statusSchema, 'Everything needed is reachable'),
          503: json(statusSchema, 'Something is down'),
        },
      },
    },
    '/api/v1/auth/signup': {
      post: {
        operationId: 'signUp',
        summary: 'Create a business and its owner, and log in',
        requestBody: input(signupSchema),
        responses: {
          201: json(sessionSchema, 'Created. Also sets the refresh cookie.'),
          400: error('A field is missing or wrong'),
          409: error('The email already has an account'),
          429: error('Too many attempts'),
        },
      },
    },
    '/api/v1/auth/login': {
      post: {
        operationId: 'logIn',
        summary: 'Log in',
        requestBody: input(loginSchema),
        responses: {
          200: json(sessionSchema, 'Logged in. Also sets the refresh cookie.'),
          400: error('A field is missing or wrong'),
          401: error('Wrong email or password'),
          429: error('Too many attempts'),
        },
      },
    },
    '/api/v1/auth/google': {
      post: {
        operationId: 'logInWithGoogle',
        summary: 'Log in with Google, or create a business when `businessName` is given',
        requestBody: input(googleLoginSchema),
        responses: {
          200: json(sessionSchema, 'Logged in. Also sets the refresh cookie.'),
          201: json(sessionSchema, 'Created. Also sets the refresh cookie.'),
          400: error('A field is wrong, or `google_login_invalid`: the credential is not valid'),
          404: error('`google_account_new`: send the credential again with a `businessName`'),
          409: error('`email_has_password`: log in with the password, then connect Google'),
          429: error('Too many attempts'),
          503: error('Login with Google is not set up'),
        },
      },
    },
    '/api/v1/auth/google/link': {
      post: {
        operationId: 'linkGoogle',
        summary: 'Connect Google to the logged-in account',
        security: [{ accessToken: [] }],
        requestBody: input(googleLinkSchema),
        responses: {
          204: { description: 'Connected. The email is now verified.' },
          400: error('A field is wrong, or `google_login_invalid`: the credential is not valid'),
          401: error('Not logged in'),
          409: error(
            '`google_email_differs`, `google_already_connected` or `google_in_use` by another account',
          ),
          429: error('Too many attempts'),
          503: error('Login with Google is not set up'),
        },
      },
    },
    '/api/v1/auth/refresh': {
      post: {
        operationId: 'refreshSession',
        summary: 'Get a new access token with the refresh cookie',
        security: refreshCookie,
        responses: {
          200: json(sessionSchema, 'A new access token, and a new refresh cookie'),
          401: error('The session is over'),
        },
      },
    },
    '/api/v1/auth/logout': {
      post: {
        operationId: 'logOut',
        summary: 'End this login',
        security: refreshCookie,
        responses: { 204: { description: 'Logged out' } },
      },
    },
    '/api/v1/me': {
      get: {
        operationId: 'getAccount',
        summary: 'The logged-in user and business',
        security: [{ accessToken: [] }],
        responses: {
          200: json(accountSchema, 'The account'),
          401: error('Not logged in'),
        },
      },
    },
    '/api/v1/documents': {
      get: {
        operationId: 'listDocuments',
        summary: 'All documents of the business, newest first',
        security: accessToken,
        responses: {
          200: json(documentListSchema, 'The documents'),
          401: error('Not logged in'),
        },
      },
      post: {
        operationId: 'uploadDocument',
        summary: 'Upload a PDF, TXT, Markdown or CSV file of at most 10 MB',
        security: accessToken,
        parameters: [{ name: 'filename', in: 'query', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/octet-stream': { schema: { type: 'string', format: 'binary' } },
          },
        },
        responses: {
          201: json(documentSchema, 'Saved. It is processed in the background.'),
          400: error('The name of the file is missing'),
          401: error('Not logged in'),
          409: error('`already_uploaded` or `document_limit`'),
          413: error('`file_too_large`'),
          415: error('`unsupported_type`'),
          422: error(`The file cannot be used: ${unusableFileCodes}`),
          429: error('Too many uploads'),
          503: error('`documents_unavailable`, or `uploads_busy` with files of others'),
        },
      },
    },
    '/api/v1/documents/{id}': {
      delete: {
        operationId: 'deleteDocument',
        summary: 'Delete a document and its text',
        security: accessToken,
        parameters: [pathId],
        responses: {
          204: { description: 'Deleted' },
          401: error('Not logged in'),
          404: error('`document_not_found`'),
        },
      },
    },
    '/api/v1/documents/{id}/retry': {
      post: {
        operationId: 'retryDocument',
        summary: 'Try a failed document again',
        security: accessToken,
        parameters: [pathId],
        responses: {
          200: json(documentSchema, 'It is waiting again'),
          401: error('Not logged in'),
          404: error('`document_not_found`'),
          409: error('`document_not_failed`'),
          503: error('`documents_unavailable`'),
        },
      },
    },
    '/api/v1/widget-settings': {
      get: {
        operationId: 'getWidgetSettings',
        summary: 'The chat widget of the business. It is created on the first request.',
        security: accessToken,
        responses: {
          200: json(widgetSettingsSchema, 'The settings'),
          401: error('Not logged in'),
        },
      },
      put: {
        operationId: 'changeWidgetSettings',
        summary: 'Change the chat widget',
        security: accessToken,
        requestBody: input(changeWidgetSchema),
        responses: {
          200: json(widgetSettingsSchema, 'The new settings'),
          400: error('A field is missing or wrong'),
          401: error('Not logged in'),
        },
      },
    },
    '/api/v1/auth/invitation': {
      post: {
        operationId: 'getInvitation',
        summary: 'What an invitation link stands for',
        requestBody: input(invitationQuerySchema),
        responses: {
          200: json(invitationInfoSchema, 'The business and the role'),
          404: error('`invitation_invalid`: used already, or too old'),
          429: error('Too many attempts'),
        },
      },
    },
    '/api/v1/auth/join': {
      post: {
        operationId: 'join',
        summary: 'Create a login in the business that sent the invitation',
        requestBody: input(joinSchema),
        responses: joinResponses,
      },
    },
    '/api/v1/auth/google/join': {
      post: {
        operationId: 'joinWithGoogle',
        summary: 'The same with a Google account',
        requestBody: input(googleJoinSchema),
        responses: joinResponses,
      },
    },
    '/api/v1/team': {
      get: {
        operationId: 'getTeam',
        summary: 'Who can open the dashboard, and who is invited. Only for the owner.',
        security: accessToken,
        responses: { 200: json(teamSchema, 'The team'), ...ownerErrors },
      },
    },
    '/api/v1/team/invitations': {
      post: {
        operationId: 'invite',
        summary: 'Make a link that lets one person join. It works once, for 7 days.',
        security: accessToken,
        requestBody: input(inviteSchema),
        responses: {
          201: json(newInvitationSchema, 'The invitation with the token for the link'),
          400: error('A field is missing or wrong'),
          409: error('`team_full`'),
          ...ownerErrors,
        },
      },
    },
    '/api/v1/team/invitations/{id}': {
      delete: {
        operationId: 'cancelInvitation',
        summary: 'Make a link useless',
        security: accessToken,
        parameters: [pathId],
        responses: {
          204: { description: 'Deleted' },
          404: error('`member_not_found`'),
          ...ownerErrors,
        },
      },
    },
    '/api/v1/team/members/{id}': {
      patch: {
        operationId: 'changeMember',
        summary: 'Give a member another role. It works at once.',
        security: accessToken,
        parameters: [pathId],
        requestBody: input(changeMemberSchema),
        responses: {
          204: { description: 'Changed' },
          400: error('This role does not exist'),
          404: error('`member_not_found`, also for the owner'),
          ...ownerErrors,
        },
      },
      delete: {
        operationId: 'removeMember',
        summary: 'Remove a member, who is logged out at once',
        security: accessToken,
        parameters: [pathId],
        responses: {
          204: { description: 'Removed' },
          404: error('`member_not_found`, also for the owner'),
          ...ownerErrors,
        },
      },
    },
    '/api/v1/business': {
      delete: {
        operationId: 'deleteBusiness',
        summary: 'Delete the account and everything that belongs to the business, for good',
        security: accessToken,
        requestBody: input(deleteBusinessSchema),
        responses: {
          204: { description: 'Deleted' },
          400: error('The name of the business or the password is wrong'),
          401: error('Not logged in'),
          429: error('Too many attempts'),
        },
      },
    },
    '/api/v1/business/export': {
      get: {
        operationId: 'exportBusiness',
        summary: 'Everything the app knows about the business, as a JSON file',
        security: accessToken,
        responses: {
          200: {
            description: 'The file. It has no passwords, keys, recordings or pictures.',
            content: { 'application/json': { schema: { type: 'object' } } },
          },
          401: error('Not logged in'),
          429: error('Too many attempts'),
        },
      },
    },
    '/api/v1/conversations': {
      get: {
        operationId: 'listConversations',
        summary: 'Conversations with customers, newest first, 30 at a time',
        security: accessToken,
        parameters: [
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['open', 'needs_human', 'closed'] },
          },
          { name: 'before', in: 'query', schema: { type: 'string', format: 'date-time' } },
        ],
        responses: {
          200: json(conversationListSchema, 'The conversations'),
          400: error('A filter is wrong'),
          401: error('Not logged in'),
        },
      },
    },
    '/api/v1/conversations/{id}': {
      get: {
        operationId: 'getConversation',
        summary: 'One conversation with its messages and sources',
        security: accessToken,
        parameters: [pathId],
        responses: {
          200: json(conversationDetailSchema, 'The conversation'),
          401: error('Not logged in'),
          404: error('`conversation_not_found`'),
        },
      },
      patch: {
        operationId: 'changeConversation',
        summary: 'Close or open a conversation, or pause the agent in it',
        security: accessToken,
        parameters: [pathId],
        requestBody: input(changeConversationSchema),
        responses: {
          204: { description: 'Changed' },
          400: error('A field is wrong'),
          401: error('Not logged in'),
          404: error('`conversation_not_found`'),
        },
      },
      delete: {
        operationId: 'deleteConversation',
        summary: 'Delete a conversation with its messages, files and tickets. Orders stay.',
        security: accessToken,
        parameters: [pathId],
        responses: {
          204: { description: 'Deleted' },
          401: error('Not logged in'),
          404: error('`conversation_not_found`'),
        },
      },
    },
    '/api/v1/conversations/{id}/messages': {
      post: {
        operationId: 'replyToCustomer',
        summary: 'Write to the customer as a person. The agent is quiet for the next 24 hours.',
        security: accessToken,
        parameters: [pathId],
        requestBody: input(sendMessageSchema),
        responses: {
          201: json(messageSchema, 'The message, which has reached the customer'),
          400: error('The text is missing or too long'),
          401: error('Not logged in'),
          404: error('`conversation_not_found`'),
          409: error('`channel_disconnected`'),
          502: error('`not_delivered`: Telegram or Messenger refused it'),
        },
      },
    },
    '/api/v1/conversations/{id}/messages/{messageId}/voice': {
      get: {
        operationId: 'getVoice',
        summary: 'What a customer recorded. It is deleted after 30 days.',
        security: accessToken,
        parameters: [pathId, { ...pathId, name: 'messageId' }],
        responses: {
          200: audio,
          401: error('Not logged in'),
          404: error('`voice_not_found`'),
        },
      },
    },
    '/api/v1/conversations/{id}/messages/{messageId}/picture': {
      get: {
        operationId: 'getPicture',
        summary: 'A picture that a customer sent. It is deleted after 30 days.',
        security: accessToken,
        parameters: [pathId, { ...pathId, name: 'messageId' }],
        responses: {
          200: image,
          401: error('Not logged in'),
          404: error('`picture_not_found`'),
        },
      },
    },
    '/api/v1/notifications': {
      get: {
        operationId: 'getNotificationKey',
        summary: 'The key that a browser needs to subscribe to notifications',
        security: accessToken,
        responses: {
          200: json(notificationKeySchema, 'The key'),
          401: error('Not logged in'),
        },
      },
      post: {
        operationId: 'subscribe',
        summary: 'Send notifications to this browser, starting with one that says so',
        security: accessToken,
        requestBody: input(subscribeSchema),
        responses: {
          204: { description: 'Notifications are on' },
          400: error('This is not a subscription of a known browser'),
          401: error('Not logged in'),
        },
      },
      delete: {
        operationId: 'unsubscribe',
        summary: 'Stop notifications to this browser',
        security: accessToken,
        requestBody: input(unsubscribeSchema),
        responses: {
          204: { description: 'Notifications are off' },
          400: error('The address is wrong'),
          401: error('Not logged in'),
        },
      },
    },
    '/api/v1/orders': {
      get: {
        operationId: 'listOrders',
        summary: 'The newest orders of the business, 100 at most',
        security: accessToken,
        parameters: [
          {
            name: 'search',
            in: 'query',
            description: 'A part of the number, the name or the phone number',
            schema: { type: 'string', maxLength: 60 },
          },
        ],
        responses: {
          200: json(orderListSchema, 'The orders'),
          401: error('Not logged in'),
        },
      },
    },
    ...csvPaths('/api/v1/orders', 'Orders', 'orders'),
    ...csvPaths('/api/v1/shop/products', 'Products', 'products'),
    '/api/v1/orders/demo': {
      post: {
        operationId: 'addDemoOrders',
        summary: 'Add a few invented orders to try the order check',
        security: accessToken,
        responses: {
          201: json(orderListSchema, 'All orders'),
          401: error('Not logged in'),
        },
      },
    },
    '/api/v1/report': {
      get: {
        operationId: 'getReport',
        summary: 'How well the agent works, with the ratings of customers',
        security: accessToken,
        parameters: [
          {
            name: 'timeZone',
            in: 'query',
            description: 'For the busy hours, such as `Asia/Dhaka`. The default is `UTC`.',
            schema: { type: 'string' },
          },
        ],
        responses: {
          200: json(reportSchema, 'The last 30 days, and the 30 days before'),
          400: error('This time zone does not exist'),
          401: error('Not logged in'),
        },
      },
    },
    '/api/v1/orders/{id}': {
      patch: {
        operationId: 'changeOrder',
        summary: 'Change the state of an order, or the day it arrives',
        security: accessToken,
        parameters: [pathId],
        requestBody: input(changeOrderSchema),
        responses: {
          204: { description: 'Changed' },
          400: error('A field is wrong'),
          401: error('Not logged in'),
          404: error('`order_not_found`'),
        },
      },
    },
    '/api/v1/shop': {
      get: {
        operationId: 'getShop',
        summary: 'Products, delivery, and whether customers can order in the chat',
        security: accessToken,
        responses: { 200: json(shopSchema, 'The shop'), 401: error('Not logged in') },
      },
      put: {
        operationId: 'saveShopSettings',
        summary: 'Turn orders in the chat on or off, and set the delivery',
        security: accessToken,
        requestBody: input(shopSettingsSchema),
        responses: {
          204: { description: 'Saved' },
          400: error('A field is wrong'),
          401: error('Not logged in'),
        },
      },
    },
    '/api/v1/shop/products': {
      post: {
        operationId: 'addProduct',
        summary: 'Add a product',
        security: accessToken,
        requestBody: input(productInputSchema),
        responses: {
          201: json(productSchema, 'The product'),
          400: error('A field is wrong'),
          401: error('Not logged in'),
          409: error('`product_exists`, `product_limit`'),
        },
      },
    },
    '/api/v1/shop/products/{id}': {
      put: {
        operationId: 'changeProduct',
        summary: 'Change a product',
        security: accessToken,
        parameters: [pathId],
        requestBody: input(productInputSchema),
        responses: {
          204: { description: 'Changed' },
          400: error('A field is wrong'),
          401: error('Not logged in'),
          404: error('`product_not_found`'),
          409: error('`product_exists`'),
        },
      },
      delete: {
        operationId: 'deleteProduct',
        summary: 'Delete a product. Orders stay as they are.',
        security: accessToken,
        parameters: [pathId],
        responses: {
          204: { description: 'Deleted' },
          401: error('Not logged in'),
          404: error('`product_not_found`'),
        },
      },
    },
    '/api/v1/teaching': {
      get: {
        operationId: 'getTeaching',
        summary: 'What the agent could not answer, and what the owner taught it',
        security: accessToken,
        responses: {
          200: json(teachingSchema, 'At most 50 questions, and all answers'),
          401: error('Not logged in'),
        },
      },
    },
    '/api/v1/teaching/answers': {
      post: {
        operationId: 'teachAnswer',
        summary: 'Teach the agent an answer',
        security: accessToken,
        requestBody: input(teachQuestionSchema),
        responses: {
          201: json(taughtAnswerSchema, 'Saved. The agent can use it when its status is `ready`.'),
          400: error('A field is missing or wrong'),
          401: error('Not logged in'),
          409: error('`already_taught`, `answer_limit`'),
          429: error('Too many answers in one hour'),
          503: error('`documents_unavailable`'),
        },
      },
    },
    '/api/v1/teaching/answers/{id}': {
      put: {
        operationId: 'changeAnswer',
        summary: 'Change an answer. It gets a new id.',
        security: accessToken,
        parameters: [pathId],
        requestBody: input(teachSchema),
        responses: {
          200: json(taughtAnswerSchema, 'The new answer'),
          400: error('A field is missing or wrong'),
          401: error('Not logged in'),
          404: error('`answer_not_found`'),
          409: error('`already_taught`'),
          429: error('Too many answers in one hour'),
          503: error('`documents_unavailable`'),
        },
      },
      delete: {
        operationId: 'deleteAnswer',
        summary: 'Delete an answer',
        security: accessToken,
        parameters: [pathId],
        responses: {
          204: { description: 'Deleted' },
          401: error('Not logged in'),
          404: error('`answer_not_found`'),
        },
      },
    },
    '/api/v1/teaching/questions/{id}': {
      delete: {
        operationId: 'dismissQuestion',
        summary: 'Take an unanswered question off the list',
        security: accessToken,
        parameters: [pathId],
        responses: {
          204: { description: 'Off the list, with equal questions of other customers' },
          401: error('Not logged in'),
          404: error('`question_not_found`'),
        },
      },
    },
    '/api/v1/tickets': {
      get: {
        operationId: 'listTickets',
        summary: 'Requests of customers, newest first, 30 at a time',
        security: accessToken,
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['open', 'closed'] } },
          { name: 'before', in: 'query', schema: { type: 'string', format: 'date-time' } },
        ],
        responses: {
          200: json(ticketListSchema, 'The tickets'),
          400: error('A filter is wrong'),
          401: error('Not logged in'),
        },
      },
    },
    '/api/v1/tickets/{id}': {
      patch: {
        operationId: 'changeTicket',
        summary: 'Close a ticket or open it again',
        security: accessToken,
        parameters: [pathId],
        requestBody: input(changeTicketSchema),
        responses: {
          204: { description: 'Changed' },
          400: error('The status is wrong'),
          401: error('Not logged in'),
          404: error('`ticket_not_found`'),
        },
      },
    },
    '/api/v1/usage': {
      get: {
        operationId: 'getUsage',
        summary: 'Answers, tokens and limits of the business',
        security: accessToken,
        responses: { 200: json(usageSchema, 'The usage'), 401: error('Not logged in') },
      },
    },
    '/api/v1/channels': {
      get: {
        operationId: 'listChannels',
        summary: 'The Telegram bots and Facebook Pages of the business',
        security: accessToken,
        responses: { 200: json(channelListSchema, 'The channels'), 401: error('Not logged in') },
      },
    },
    '/api/v1/channels/telegram': {
      post: {
        operationId: 'connectTelegram',
        summary: 'Connect a Telegram bot with its token',
        security: accessToken,
        requestBody: input(connectTelegramSchema),
        responses: channelResponses,
      },
    },
    '/api/v1/channels/messenger': {
      post: {
        operationId: 'connectMessenger',
        summary: 'Connect a Facebook Page with its access token and the secret of the Meta app',
        security: accessToken,
        requestBody: input(connectMessengerSchema),
        responses: channelResponses,
      },
    },
    '/api/v1/channels/{id}': {
      delete: {
        operationId: 'disconnectChannel',
        summary: 'Disconnect a channel and delete its keys. Its conversations stay.',
        security: accessToken,
        parameters: [pathId],
        responses: {
          204: { description: 'Disconnected' },
          401: error('Not logged in'),
          404: error('`channel_not_found`'),
        },
      },
    },
    '/api/v1/chat': {
      post: {
        operationId: 'startChat',
        summary: 'Start a chat with the public key of a widget',
        requestBody: input(startChatSchema),
        responses: {
          201: json(chatStartedSchema, 'A token for one conversation, and the look of the widget'),
          400: error('A field is missing or wrong'),
          403: error('`website_not_allowed`'),
          404: error('`widget_not_found`'),
          429: error('Too many attempts'),
          451: error('`region_unavailable`: the free AI plan may not be used there'),
        },
      },
    },
    '/api/v1/chat/messages': {
      get: {
        operationId: 'getChat',
        summary: 'The messages of this chat',
        security: chatToken,
        responses: { 200: json(chatSchema, 'The chat'), 401: error('`chat_expired`') },
      },
      post: {
        operationId: 'sendMessage',
        summary: 'Send a message and wait for the answer. This can take up to a minute.',
        security: chatToken,
        requestBody: input(sendMessageSchema),
        responses: {
          201: json(sentMessageSchema, 'The answer'),
          400: error('The message is empty or too long'),
          401: error('`chat_expired`'),
          409: error('`still_answering`'),
          429: error('Too many messages'),
          503: error('`chat_unavailable`'),
        },
      },
      delete: {
        operationId: 'deleteChat',
        summary: 'Delete everything that the customer wrote in this chat. Orders stay.',
        security: chatToken,
        responses: {
          204: { description: 'Deleted' },
          401: error('`chat_expired`'),
          429: error('Too many messages'),
        },
      },
    },
    '/api/v1/chat/live-voice': {
      post: {
        operationId: 'openLiveVoice',
        summary: 'Open a session in which words appear while the customer speaks',
        security: chatToken,
        parameters: [spokenLanguage],
        responses: {
          201: json(liveVoiceSchema, 'What the browser needs to connect to the AI service'),
          401: error('`chat_expired`'),
          429: error('Too many attempts'),
          503: error('`voice_unavailable`'),
        },
      },
    },
    '/api/v1/chat/transcript': {
      post: {
        operationId: 'transcribe',
        summary: 'Turn a recording into text for the message box. Nothing is saved.',
        security: chatToken,
        parameters: [spokenLanguage],
        requestBody: recording,
        responses: { 200: json(transcriptSchema, 'What was said'), ...voiceErrors },
      },
    },
    '/api/v1/chat/voice-messages': {
      post: {
        operationId: 'sendVoice',
        summary: 'Send a recording as a message and wait for the answer',
        security: chatToken,
        parameters: [spokenLanguage],
        requestBody: recording,
        responses: {
          201: json(sentVoiceSchema, 'The text of the recording, and the answer'),
          409: error('`still_answering`'),
          ...voiceErrors,
        },
      },
    },
    '/api/v1/chat/pictures': {
      post: {
        operationId: 'sendPicture',
        summary: 'Send a picture as a message and wait for the answer',
        security: chatToken,
        parameters: [
          {
            name: 'X-Caption',
            in: 'header',
            description: 'What the customer wrote with it, encoded like a part of an address',
            schema: { type: 'string' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/octet-stream': { schema: { type: 'string', format: 'binary' } },
          },
        },
        responses: {
          201: json(sentVoiceSchema, 'The message with what the picture shows, and the answer'),
          401: error('`chat_expired`'),
          409: error('`still_answering`'),
          413: error('`picture_too_large`: 1.5 MB at most'),
          415: error('`picture_wrong_type`: JPEG, PNG or WebP'),
          422: error('`picture_unclear`'),
          429: error('Too many messages or pictures'),
          503: error('`picture_unavailable` or `chat_unavailable`'),
        },
      },
    },
    '/api/v1/chat/messages/{id}/picture': {
      get: {
        operationId: 'getOwnPicture',
        summary: 'A picture of this chat. It is deleted after 30 days.',
        security: chatToken,
        parameters: [pathId],
        responses: {
          200: image,
          401: error('`chat_expired`'),
          404: error('`picture_not_found`'),
        },
      },
    },
    '/api/v1/chat/messages/{id}/voice': {
      get: {
        operationId: 'getOwnVoice',
        summary: 'A recording of this chat. It is deleted after 30 days.',
        security: chatToken,
        parameters: [pathId],
        responses: {
          200: audio,
          401: error('`chat_expired`'),
          404: error('`voice_not_found`'),
        },
      },
    },
    '/api/v1/chat/order': {
      post: {
        operationId: 'checkOrder',
        summary: 'Show an order to the customer who placed it',
        security: chatToken,
        requestBody: input(checkOrderFormSchema),
        responses: {
          201: json(sentMessageSchema, 'The state of the order'),
          400: error('A field is missing or wrong'),
          401: error('`chat_expired`'),
          404: error('`order_not_found`: the number or the contact is wrong'),
          429: error('Too many attempts'),
        },
      },
    },
    '/api/v1/chat/rating': {
      put: {
        operationId: 'rateChat',
        summary: 'Give the chat 1 to 5 stars, or change them',
        security: chatToken,
        requestBody: input(rateChatSchema),
        responses: {
          204: { description: 'Saved' },
          400: error('A field is missing or wrong'),
          401: error('`chat_expired`'),
          404: error('`conversation_not_found`: nothing was written yet'),
          429: error('Too many messages'),
        },
      },
    },
    '/api/v1/chat/shop': {
      get: {
        operationId: 'getChatShop',
        summary: 'What a customer can order in this chat',
        security: chatToken,
        responses: {
          200: json(shopSchema, 'Products that are in stock, and the delivery'),
          401: error('`chat_expired`'),
          409: error('`orders_closed`'),
        },
      },
    },
    '/api/v1/chat/purchase': {
      post: {
        operationId: 'purchase',
        summary: 'Order products, and pay in cash on delivery',
        security: chatToken,
        requestBody: input(purchaseSchema),
        responses: {
          201: json(sentMessageSchema, 'The order is saved'),
          400: error('A field is missing or wrong'),
          401: error('`chat_expired`'),
          409: error('`orders_closed`, or `order_changed` when a price is not the same any more'),
          429: error('Too many messages or orders'),
        },
      },
    },
    '/api/v1/chat/ticket': {
      post: {
        operationId: 'openTicket',
        summary: 'Send a request to the team',
        security: chatToken,
        requestBody: input(ticketFormSchema),
        responses: {
          201: json(sentMessageSchema, 'The ticket is saved'),
          400: error('A field is missing or wrong'),
          401: error('`chat_expired`'),
          429: error('Too many messages'),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      accessToken: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      chatToken: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      refreshCookie: { type: 'apiKey', in: 'cookie', name: 'refresh_token' },
    },
  },
};
