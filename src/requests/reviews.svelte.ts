import { errorMessage, string, type JsonObject, type RequestId } from "../codex/client";
import type { Connection } from "../codex/connection.svelte";
import type { MessageEntry } from "../conversation/conversation-items";
import { approvalRequest, approvalResponse, type Approval } from "./approval-requests";
import { toolQuestions, type Answer, type Question, type QuestionRequest } from "./questions";

type ActiveQuestion =
  | { kind: "tool"; id: RequestId; turnId: string; questions: Question[] }
  | { kind: "message"; id: string; questions: Question[] };

export class Reviews {
  approvals = $state<Array<Approval & { key: number }>>([]);
  private approvalKey = 0;
  questionRequests = $state<QuestionRequest[]>([]);
  activeQuestion = $state<ActiveQuestion | null>(null);
  questionOpen = $state(false);
  questionSending = $state(false);
  questionError = $state("");
  submittedQuestionId = $state("");

  constructor(
    private readonly connection: Connection,
    private readonly getTurnId: () => string,
    private readonly submitMessageAnswer: (text: string) => Promise<void>,
    private readonly onOutput: () => void,
  ) {}

  waitingFor = $derived.by(() => {
    const current = this.getTurnId();
    if (!current) return null;
    if (this.questionRequests.some(({ blocking, turnId }) => blocking && turnId === current)) return "question";
    if (this.approvals.some(({ status, turnId }) => status === "pending" && turnId === current)) return "approval";
    return null;
  });

  reset() {
    this.approvals = [];
    this.submittedQuestionId = "";
    this.endPendingReviews();
  }

  endPendingReviews(turnId?: string) {
    for (const approval of this.approvals) {
      if (approval.status !== "pending") continue;
      if (turnId === undefined || (approval.turnId === turnId && !approval.sending)) approval.status = "closed";
    }
    this.questionRequests = this.questionRequests.filter((request) => turnId !== undefined && request.turnId !== turnId);
    if (turnId === undefined || (this.activeQuestion?.kind === "tool" && this.activeQuestion.turnId === turnId)) {
      this.closeQuestion();
    }
  }

  receive(method: string, id: RequestId, params: JsonObject, canPrompt: boolean) {
    if (method === "item/tool/requestUserInput") {
      const questions = toolQuestions(params.questions);
      if (!questions.length) return false;
      const request = { id, turnId: string(params.turnId), blocking: params.isBlocking !== false, questions };
      this.questionRequests.push(request);
      if (request.blocking && !this.questionOpen && canPrompt) {
        this.openToolQuestion(request);
      }
      return true;
    }

    const approval = approvalRequest(method, id, params);
    if (!approval) return false;
    this.approvals.push({ ...approval, key: ++this.approvalKey });
    this.onOutput();
    return true;
  }

  resolve(requestId: unknown) {
    const approval = this.approvals.find(({ id, status }) => id === requestId && status === "pending");
    if (approval && !approval.sending) approval.status = "closed";
    this.questionRequests = this.questionRequests.filter(({ id }) => id !== requestId);
    if (this.activeQuestion?.kind === "tool" && this.activeQuestion.id === requestId) this.closeQuestion();
  }

  async answerApproval(approval: Approval, decision: "accept" | Approval["declineDecision"]) {
    const currentClient = this.connection.client;
    if (!currentClient || approval.status !== "pending" || approval.sending) return;
    approval.sending = true;
    try {
      const response = approvalResponse(approval, decision);
      await currentClient.respond(approval.id, response.result);
      if (approval.status === "pending") approval.status = response.status;
    } catch (error) {
      this.connection.failure = errorMessage(error);
      if (approval.turnId !== this.getTurnId()) approval.status = "closed";
    } finally {
      approval.sending = false;
    }
  }

  private openQuestion(question: ActiveQuestion) {
    if (this.questionSending) return;
    if (this.activeQuestion?.kind !== question.kind || this.activeQuestion.id !== question.id) {
      this.activeQuestion = question;
      this.questionError = "";
    }
    this.questionOpen = true;
  }

  openToolQuestion({ id, turnId, questions }: QuestionRequest) {
    this.openQuestion({ kind: "tool", id, turnId, questions });
  }

  openMessageQuestion(entry: MessageEntry) {
    if (this.submittedQuestionId !== entry.id && entry.questions?.length) {
      this.openQuestion({ kind: "message", id: entry.id, questions: entry.questions });
    }
  }

  private closeQuestion() {
    this.questionOpen = false;
    this.activeQuestion = null;
    this.questionSending = false;
    this.questionError = "";
  }

  async answerQuestion(answers: Answer[]) {
    const selection = this.activeQuestion;
    const currentClient = this.connection.client;
    if (!selection || !this.connection.info || !currentClient || this.questionSending) return;
    this.questionSending = true;
    this.questionError = "";
    try {
      if (selection.kind === "tool") {
        const response = Object.fromEntries(selection.questions.map(({ id, options }, index) => {
          const { option, text } = answers[index];
          const values = option ? [option] : options.length ? ["None of the above"] : [];
          if (text) values.push("user_note: " + text);
          return [id, { answers: values }];
        }));
        await currentClient.respond(selection.id, { answers: response });
        if (this.connection.client === currentClient) {
          const id = selection.id;
          this.questionRequests = this.questionRequests.filter((request) => request.id !== id);
        }
      } else {
        const message = selection.questions.map(({ title }, index) =>
          title + "\n" + (answers[index].option ?? answers[index].text),
        ).join("\n\n");
        await this.submitMessageAnswer(message);
        if (this.activeQuestion === selection) this.submittedQuestionId = selection.id;
      }
      if (this.activeQuestion === selection) this.closeQuestion();
    } catch (error) {
      if (this.activeQuestion === selection) this.questionError = errorMessage(error);
    } finally {
      if (this.activeQuestion === selection) this.questionSending = false;
    }
  }
}
