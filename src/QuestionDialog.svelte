<script lang="ts">
  import { untrack } from "svelte";
  import type { Answer, Question } from "./questions";

  let {
    questions, open = $bindable(), sending, error, onanswer,
  }: {
    questions: Question[];
    open: boolean;
    sending: boolean;
    error: string;
    onanswer: (answers: Answer[]) => void;
  } = $props();

  type QuestionDraft = { choice: number | "other" | null; text: string };
  let dialog = $state<HTMLDialogElement>();
  let drafts = $state<Record<string, QuestionDraft>>(untrack(() =>
    Object.fromEntries(questions.map(({ id }) => [id, { choice: null, text: "" }]))));

  $effect(() => {
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (sending) return;
    const answers = questions.map((question) => {
      const { choice, text } = drafts[question.id];
      if (typeof choice === "number") return { option: question.options[choice]?.label };
      return { text: choice === "other" || !question.options.length ? text.trim() : undefined };
    });
    if (answers.some((answer) => !answer.option && !answer.text)) return;
    onanswer(answers);
  }
</script>

<dialog class="question-dialog" bind:this={dialog} aria-labelledby="question-title"
  onclose={({ currentTarget }) => {
    // The close event can arrive after another question opens or this one reopens.
    if (currentTarget.isConnected && !currentTarget.open) open = false;
  }}>
  <header class="dialog-header">
    <!-- svelte-ignore a11y_autofocus (announce the modal title before its inputs) -->
    <h1 id="question-title" tabindex="-1" autofocus>Codex 的问题</h1>
    <button type="button" class="quiet" onclick={() => { open = false; }}>稍后回答</button>
  </header>
  <form aria-labelledby="question-title" onsubmit={submit}>
    {#each questions as question, index (question.id)}
      {@const name = "question-" + index}
      {@const draft = drafts[question.id]}
      {@const freeText = !question.options.length || draft.choice === "other"}
      <fieldset class="question-fields" disabled={sending}>
        <legend>
          {#if question.header && question.header !== question.title}<small>{question.header}</small>{/if}
          {question.title}
        </legend>
        {#each question.options as option, optionIndex}
          <label class="question-option">
            <input type="radio" {name} value={optionIndex} checked={draft.choice === optionIndex} required
              onchange={() => { draft.choice = optionIndex; }} />
            <span>{option.label}{#if option.description}<small>{option.description}</small>{/if}</span>
          </label>
        {/each}
        {#if question.allowOther && question.options.length}
          <label class="question-option">
            <input type="radio" {name} value="other"
              checked={draft.choice === "other"} required
              onchange={() => { draft.choice = "other"; }} />
            <span>填写其他答案</span>
          </label>
        {/if}
        {#if freeText}
          <label class="question-answer" for={name + "-answer"}>你的回答</label>
          {#if question.secret}
            <input id={name + "-answer"} type="password" autocomplete="off" required bind:value={draft.text} />
          {:else}
            <textarea id={name + "-answer"} rows="2" required bind:value={draft.text}></textarea>
          {/if}
        {/if}
      </fieldset>
    {/each}
    {#if error}<p class="form-error" role="alert">{error}</p>{/if}
    <div class="action-row">
      <button class="primary" type="submit" disabled={sending}>{sending ? "正在提交…" : "提交回答"}</button>
    </div>
  </form>
</dialog>
