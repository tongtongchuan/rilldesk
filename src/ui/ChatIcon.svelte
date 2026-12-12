<script module lang="ts">
  const paths = {
    folder: "M3 18V6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
    plus: "M12 5v14M5 12h14",
    conversation: "M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z",
    settings: "M4 7h5m4 0h7M9 4v6m-5 7h9m4 0h3m-7-3v6",
    diff: "M6 3h8l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h4M8 12h5m-2.5-2.5v5M8 17h5",
    model: "M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 4h6v6H9ZM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
    plan: "M10 6h10M10 12h10M10 18h10M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
    reasoning: "M12 3c0 5-3 8-8 9 5 1 8 4 8 9 1-5 4-8 8-9-4-1-7-4-8-9Z",
    terminal: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 5 3 3-3 3m5 0h3",
    tool: "M13 7a4 4 0 0 0-5 5l-4.5 4.5a2.1 2.1 0 1 0 3 3L11 15a4 4 0 0 0 5-5l-2.5 2.5-2-2L14 8Z",
    agents: "M12 7v4m-6 6v-3a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v3M14 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM8 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm12 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
    shield: "M12 3 4 6v5c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6l-8-3Z",
    approval: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-13 0 3 3 5-6",
    chevron: "m9 6 6 6-6 6",
    send: "M12 19V5m-6 6 6-6 6 6",
    stop: "M7 7h10v10H7z",
  };
  export type ChatIconName = keyof typeof paths;
</script>

<script lang="ts">
  let { name, class: className }: { name: ChatIconName; class?: string } = $props();
</script>

<svg class={["chat-icon", className]} width="16" height="16" viewBox="0 0 24 24"
  fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"
  aria-hidden="true" focusable="false">
  <path d={paths[name]} />
</svg>
