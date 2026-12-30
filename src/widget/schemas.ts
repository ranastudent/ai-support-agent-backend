import { z } from 'zod';

const text = (max: number) =>
  z
    .string({ error: 'This field is required.' })
    .trim()
    .min(1, 'This field is required.')
    .max(max, `Use at most ${max} characters.`);

const website = z
  .string()
  .trim()
  .max(300)
  .transform((value, context) => {
    const url = URL.parse(value);
    if (url && /^https?:$/.test(url.protocol)) return url.origin;
    context.addIssue({
      code: 'custom',
      message: 'Write each website with https://, such as https://example.com.',
    });
    return z.NEVER;
  });

/** What every visitor of the widget can see. */
export const widgetLookSchema = z.object({
  title: z.string(),
  welcomeMessage: z.string(),
  color: z.string(),
});

export const widgetSettingsSchema = widgetLookSchema.extend({
  publicKey: z.string(),
  allowedOrigins: z.array(z.string()).describe('Empty means every website'),
});

export const changeWidgetSchema = z.object({
  title: text(60),
  welcomeMessage: text(300),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i, 'Choose a color.')
    .toLowerCase(),
  allowedOrigins: z.array(website).max(10, 'You can add 10 websites at most.'),
});

export type WidgetSettings = z.output<typeof widgetSettingsSchema>;
export type ChangeWidget = z.output<typeof changeWidgetSchema>;
