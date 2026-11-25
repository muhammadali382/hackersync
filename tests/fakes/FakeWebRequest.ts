import type {
  BeforeRequestListener,
  BeforeSendHeadersListener,
  HttpHeaderPort,
  StreamFilterDataEvent,
  StreamFilterPort,
  WebRequestDetails,
  WebRequestPort,
} from '../../src/shared/ports.ts';

export class FakeStreamFilter implements StreamFilterPort {
  ondata: ((event: StreamFilterDataEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;

  public writtenChunks: Uint8Array[] = [];
  public closed = false;
  public disconnected = false;
  public throwOnNextWrite: Error | null = null;

  write(data: ArrayBuffer | Uint8Array): void {
    if (this.throwOnNextWrite) {
      const err = this.throwOnNextWrite;
      this.throwOnNextWrite = null;
      throw err;
    }
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
    this.writtenChunks.push(bytes.slice());
  }

  close(): void {
    this.closed = true;
  }

  disconnect(): void {
    this.disconnected = true;
  }

  getWrittenBytes(): Uint8Array {
    const total = this.writtenChunks.reduce((acc, c) => acc + c.byteLength, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of this.writtenChunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }
}

function matchUrlPattern(pattern: string, url: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`).test(url);
}

export class FakeWebRequest implements WebRequestPort {
  private beforeRequestListeners: Array<{
    urls: string[];
    listener: BeforeRequestListener;
  }> = [];
  private beforeSendHeadersListeners: Array<{
    urls: string[];
    listener: BeforeSendHeadersListener;
  }> = [];
  private filters = new Map<string, FakeStreamFilter>();
  public filterFactoryOverride: ((requestId: string) => FakeStreamFilter | null) | null = null;

  onBeforeRequest(urls: string[], listener: BeforeRequestListener, _blocking = true): () => void {
    const entry = { urls, listener };
    this.beforeRequestListeners.push(entry);
    return () => {
      this.beforeRequestListeners = this.beforeRequestListeners.filter((x) => x !== entry);
    };
  }

  onBeforeSendHeaders(
    urls: string[],
    listener: BeforeSendHeadersListener,
    _extraInfoSpec?: string[]
  ): () => void {
    const entry = { urls, listener };
    this.beforeSendHeadersListeners.push(entry);
    return () => {
      this.beforeSendHeadersListeners = this.beforeSendHeadersListeners.filter((x) => x !== entry);
    };
  }

  filterResponseData(requestId: string): StreamFilterPort | null {
    if (this.filterFactoryOverride) {
      const custom = this.filterFactoryOverride(requestId);
      if (custom) {
        this.filters.set(requestId, custom);
      }
      return custom;
    }
    const filter = new FakeStreamFilter();
    this.filters.set(requestId, filter);
    return filter;
  }

  getFilter(requestId: string): FakeStreamFilter | undefined {
    return this.filters.get(requestId);
  }

  triggerBeforeSendHeaders(
    details: Omit<WebRequestDetails, 'requestHeaders'> & { requestHeaders?: HttpHeaderPort[] }
  ): void {
    for (const entry of this.beforeSendHeadersListeners) {
      if (entry.urls.some((pat) => matchUrlPattern(pat, details.url))) {
        entry.listener(details);
      }
    }
  }

  triggerBeforeRequest(details: WebRequestDetails): void {
    for (const entry of this.beforeRequestListeners) {
      if (entry.urls.some((pat) => matchUrlPattern(pat, details.url))) {
        entry.listener(details);
      }
    }
  }

  async simulateRequestWithStream(
    details: WebRequestDetails,
    chunks: Uint8Array[],
    options: {
      emitErrorAfterChunks?: number | undefined;
      throwOnWriteChunk?: number | undefined;
    } = {}
  ): Promise<FakeStreamFilter | undefined> {
    this.triggerBeforeRequest(details);
    const filter = this.filters.get(details.requestId);
    if (!filter) return undefined;

    for (let i = 0; i < chunks.length; i++) {
      if (options.throwOnWriteChunk === i) {
        filter.throwOnNextWrite = new Error('Simulated stream write error');
      }
      const chunk = chunks[i];
      if (!chunk) continue;
      // Copy chunk into fresh ArrayBuffer so caller retains ground-truth input bytes
      const ab = chunk.slice().buffer;
      filter.ondata?.({ data: ab });

      if (options.emitErrorAfterChunks === i + 1) {
        filter.onerror?.(new Error('Simulated stream error'));
        return filter;
      }
    }

    await filter.onstop?.();
    return filter;
  }
}
