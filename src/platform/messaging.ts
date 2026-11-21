import type { MessageHandler, MessagingPort } from '../shared/ports.ts';

export class WebExtMessaging implements MessagingPort {
  async send<TResponse = unknown>(message: unknown): Promise<TResponse> {
    return (await browser.runtime.sendMessage(message)) as TResponse;
  }

  onMessage(handler: MessageHandler): () => void {
    const wrappedListener = (
      message: unknown,
      sender: browser.runtime.MessageSender,
      _sendResponse: (response?: unknown) => void
    ) => {
      // Per QUALITY §4.1: validate sender.id matches own extension ID; ignore foreign senders
      if (sender.id !== browser.runtime.id) {
        return undefined;
      }

      const result = handler(message, sender);
      if (result instanceof Promise) {
        return result;
      }
      if (result !== undefined) {
        return Promise.resolve(result);
      }
      return undefined;
    };

    browser.runtime.onMessage.addListener(wrappedListener);
    return () => {
      browser.runtime.onMessage.removeListener(wrappedListener);
    };
  }
}

export const messagingPort: MessagingPort = new WebExtMessaging();
