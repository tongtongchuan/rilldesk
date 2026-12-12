<script lang="ts">
  import { isTauri } from "@tauri-apps/api/core";
  import { open } from "@tauri-apps/plugin-dialog";
  import { onMount } from "svelte";
  import { errorMessage } from "./codex/client";
  import { Connection } from "./codex/connection.svelte";
  import Composer from "./conversation/Composer.svelte";
  import ConversationHeader from "./conversation/ConversationHeader.svelte";
  import Transcript from "./conversation/Transcript.svelte";
  import { Conversation } from "./conversation/conversation.svelte";
  import DiffDialog from "./diff/DiffDialog.svelte";
  import QuestionDialog from "./requests/QuestionDialog.svelte";
  import SettingsDialog from "./settings/SettingsDialog.svelte";
  import { Settings } from "./settings/settings.svelte";
  import Sidebar from "./workspace/Sidebar.svelte";
  import { Workspace } from "./workspace/workspace.svelte";

  let transcript: ReturnType<typeof Transcript>;
  let composer: ReturnType<typeof Composer>;
  let settingsDialog: ReturnType<typeof SettingsDialog>;
  let diffDialog: ReturnType<typeof DiffDialog>;

  const connection = new Connection();
  const workspace = new Workspace();
  const chat = new Conversation(connection, workspace, () => transcript.scrollToEnd(), () => transcript.follow());
  const settings = new Settings(connection, workspace, () => chat.activeSession);
  const { reviews } = chat;

  $effect(() => workspace.persist());

  onMount(() => {
    if (isTauri()) void connect();
    else connection.failure = "请在桌面应用中打开此界面。";
    return () => { void connection.close(); };
  });

  function connect() {
    if (connection.connecting || chat.busy) return;
    chat.disconnect();
    settings.reset();
    void connection.connect(workspace.binary, {
      onEvent: (event) => chat.receive(event, !settingsDialog.isOpen() && !diffDialog.isOpen()),
      onClose: () => chat.disconnect(),
      onReady: async () => {
        await Promise.all([settings.load(), chat.restore()]);
      },
    });
  }

  async function chooseWorkspace() {
    if (chat.busy || connection.connecting) return;
    try {
      const path = await open({ directory: true, multiple: false, title: "打开工作区" });
      if (typeof path !== "string" || path === workspace.path || chat.busy || connection.connecting) return;
      workspace.switchTo(path);
      await Promise.all([chat.switchWorkspace(), settings.switchWorkspace()]);
    } catch (error) {
      connection.failure = errorMessage(error);
    }
  }

  function newThread() {
    chat.newThread();
    composer.focus();
  }

  function openSettings() {
    settingsDialog.show();
  }
</script>

<a class="skip-link" href="#chat-title">跳到会话</a>
<div class="desktop">
  <Sidebar {chat} {chooseWorkspace} {newThread} {openSettings} />
  <main class="conversation">
    <ConversationHeader {workspace} thread={chat.thread} hasChanges={chat.timeline.diffFiles.length > 0}
      {openSettings} openDiff={() => diffDialog.show()} />
    <Transcript bind:this={transcript} {chat} {chooseWorkspace} />
    <Composer bind:this={composer} {chat} {settings} {openSettings} />
  </main>
</div>

<SettingsDialog bind:this={settingsDialog} {settings} {connection} {connect} busy={chat.busy}
  hasSession={Boolean(chat.thread && chat.attachedThreadId)} />
<DiffDialog bind:this={diffDialog} files={chat.timeline.diffFiles} />
{#if reviews.activeQuestion}
  {#key reviews.activeQuestion}
    <QuestionDialog questions={reviews.activeQuestion.questions} bind:open={reviews.questionOpen}
      sending={reviews.questionSending} error={reviews.questionError} onanswer={(answers) => reviews.answerQuestion(answers)} />
  {/key}
{/if}
