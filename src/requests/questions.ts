import { object, string, type RequestId } from "../codex/client";

export type Question = {
  id: string;
  title: string;
  header: string;
  options: Array<{ label: string; description: string }>;
  allowOther: boolean;
  secret: boolean;
};

export type QuestionRequest = {
  id: RequestId;
  turnId: string;
  blocking: boolean;
  questions: Question[];
};

export type Answer = { option?: string; text?: string };

export function toolQuestions(value: unknown): Question[] {
  if (!Array.isArray(value)) return [];
  return value.map(object).map((question) => ({
    id: string(question.id),
    title: string(question.question),
    header: string(question.header),
    options: (Array.isArray(question.options) ? question.options : []).map(object)
      .map(({ label, description }) => ({ label: string(label), description: string(description) }))
      .filter(({ label }) => label),
    allowOther: question.isOther === true,
    secret: question.isSecret === true,
  })).filter(({ id, title }) => id && title);
}

export function asyncQuestions(value: unknown): Question[] {
  if (!Array.isArray(value)) return [];
  return value.map(object).map((question, index) => ({
    id: String(index),
    title: string(question.title),
    header: "",
    options: (Array.isArray(question.options) ? question.options : []).map(string).filter(Boolean)
      .map((label) => ({ label, description: "" })),
    allowOther: true,
    secret: false,
  })).filter(({ title }) => title);
}
