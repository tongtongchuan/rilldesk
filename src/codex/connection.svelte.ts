import { CodexClient, errorMessage, type Initialization, type ServerEvent } from "./client";

type ConnectionHandlers = {
  onEvent: (event: ServerEvent) => void;
  onClose: () => void;
  onReady: () => Promise<void>;
};

export class Connection {
  client: CodexClient | undefined;
  info = $state<Initialization | null>(null);
  connecting = $state(false);
  failure = $state("");

  async close() {
    const previous = this.client;
    this.client = undefined;
    this.info = null;
    await previous?.close().catch(() => {});
  }

  async connect(binary: string, { onEvent, onClose, onReady }: ConnectionHandlers) {
    this.connecting = true;
    this.failure = "";
    await this.close();

    const next = new CodexClient(
      (event) => { if (this.client === next) onEvent(event); },
      (reason) => {
        if (this.client !== next) return;
        // Invalidate the client even if the initialized notification is still in flight.
        void this.close();
        onClose();
        this.failure = reason;
      },
    );
    this.client = next;
    try {
      const info = await next.connect(binary.trim() || "codex");
      if (this.client !== next) return;
      this.info = info;
      await onReady();
    } catch (error) {
      if (this.client === next) this.failure = errorMessage(error);
    } finally {
      this.connecting = false;
    }
  }
}
