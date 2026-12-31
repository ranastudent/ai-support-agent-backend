import { HttpError } from '../http/errors.js';

const PROBLEMS = {
  widget_not_found: [404, 'This chat does not exist.'],
  website_not_allowed: [403, 'This chat may not be used on this website.'],
  region_unavailable: [451, 'The live chat is not available in your region.'],
  chat_expired: [401, 'This chat has ended. Please start a new one.'],
  chat_unavailable: [503, 'The chat is not available at the moment.'],
  still_answering: [409, 'Please wait for the answer to your last message.'],
  order_not_found: [404, 'No order matches this number together with this email or phone number.'],
  voice_too_long: [413, 'This recording is too long. Record one minute at most.'],
  voice_wrong_type: [415, 'This recording cannot be read. Please type your message.'],
  voice_unclear: [422, 'No words could be heard. Try again closer to the microphone, or type.'],
  voice_unavailable: [503, 'Voice does not work at the moment. Please type your message.'],
  voice_not_found: [404, 'This recording does not exist any more.'],
  picture_too_large: [413, 'This picture is too large.'],
  picture_wrong_type: [415, 'This picture cannot be read. Send a JPEG, PNG or WebP picture.'],
  picture_unclear: [422, 'The picture is too dark or blurred. Take it again, or describe it.'],
  picture_unavailable: [503, 'Pictures do not work at the moment. Please describe it in words.'],
  picture_not_found: [404, 'This picture does not exist any more.'],
  channel_disconnected: [
    409,
    'This customer wrote on a channel that is not connected any more, so nothing can be sent.',
  ],
  not_delivered: [502, 'The message could not be delivered. The customer may have left the chat.'],
  conversation_not_found: [404, 'This conversation does not exist.'],
} as const satisfies Record<string, readonly [number, string]>;

export function chatProblem(code: keyof typeof PROBLEMS): HttpError {
  const [status, message] = PROBLEMS[code];
  return new HttpError(status, code, message);
}
