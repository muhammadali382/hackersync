import type { MessageHandler, MessagingPort } from '../../src/shared/ports.ts';

export class FakeMessaging implements MessagingPort {
  private handlers = new Set<MessageHandler>();
  private sentMessages: unknown[] = [];

  async send<TResponse = unknown>(message: unknown): Promise<TResponse> {
    this.sentMessages.push(message);
    let lastResponse: unknown = undefined;

    for (const handler of this.handlers) {
      const result = await handler(message, { id: 'fake-sender' });
      if (result !== undefined) {
        lastResponse = result;
      }
    }

    return lastResponse as TResponse;
  }

  onMessage(handler: MessageHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  // Test helpers
  async simulateIncoming<TResponse = unknown>(
    message: unknown,
    sender: unknown = { id: 'simulated-sender' }
  ): Promise<TResponse> {
    let lastResponse: unknown = undefined;

    for (const handler of this.handlers) {
      const result = await handler(message, sender);
      if (result !== undefined) {
        lastResponse = result;
      }
    }

    return lastResponse as TResponse;
  }

  getSentMessages(): unknown[] {
    return [...this.sentMessages];
  }

  clear(): void {
    this.sentMessages = [];
    this.handlers.clear();
  }
}
