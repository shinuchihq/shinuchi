// @shinuchi/providers: the email provider interface and its adapters (§12.3; Worker and newsletter tab).
export * from './types.js';
export {
  resendProvider,
  RESEND_WEBHOOK_EVENTS,
  type ResendDomain,
  type ResendOptions,
  type ResendProvider,
} from './resend.js';
export { kitProvider, KIT_WEBHOOK_EVENTS, type KitOptions, type KitProvider } from './kit.js';
