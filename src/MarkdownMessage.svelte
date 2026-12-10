<script lang="ts">
  import { writeText } from "@tauri-apps/plugin-clipboard-manager";
  import { openUrl } from "@tauri-apps/plugin-opener";
  import DOMPurify from "dompurify";
  import { Marked } from "marked";

  let { text }: { text: string } = $props();
  let container = $state<HTMLDivElement>();
  const marked = new Marked({ async: false, renderer: { html: () => "" } });

  $effect(() => {
    if (!container) return;
    const fragment = DOMPurify.sanitize(marked.parse(text || "…", { async: false }), {
      RETURN_DOM_FRAGMENT: true,
      ALLOWED_TAGS: [
        "a", "blockquote", "br", "code", "del", "em", "h1", "h2", "h3", "h4", "h5", "h6",
        "hr", "input", "li", "ol", "p", "pre", "strong", "table", "tbody", "td", "th", "thead", "tr", "ul",
      ],
      ALLOWED_ATTR: ["href", "title", "start", "class", "checked", "disabled", "type"],
      ALLOW_DATA_ATTR: false,
    });
    if (!fragment) {
      container.textContent = text;
      return;
    }
    for (const link of fragment.querySelectorAll("a")) {
      const url = link.getAttribute("href") ?? "";
      if (!/^https?:\/\//i.test(url)) {
        link.removeAttribute("href");
        continue;
      }
      link.addEventListener("click", async (event) => {
        event.preventDefault();
        try {
          await openUrl(url);
        } catch {
          link.title = "无法打开链接";
        }
      });
    }
    for (const block of fragment.querySelectorAll("pre")) {
      const code = block.querySelector("code");
      if (!code) continue;
      const wrapper = document.createElement("div");
      wrapper.className = "code-block";
      const toolbar = document.createElement("div");
      toolbar.className = "code-toolbar";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "quiet";
      button.textContent = "复制代码";
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      button.addEventListener("click", async () => {
        status.textContent = "";
        try {
          await writeText(code.textContent ?? "");
          status.textContent = "已复制";
        } catch {
          status.textContent = "复制失败";
        }
      });
      const language = Array.from(code.classList).find((name) => name.startsWith("language-"))?.slice(9);
      if (language) {
        const label = document.createElement("span");
        label.className = "code-language";
        label.textContent = language;
        toolbar.append(label);
      }
      toolbar.append(status, button);
      block.replaceWith(wrapper);
      wrapper.append(toolbar, block);
    }
    for (const table of fragment.querySelectorAll("table")) {
      const wrapper = document.createElement("div");
      wrapper.className = "markdown-table";
      table.replaceWith(wrapper);
      wrapper.append(table);
    }
    container.replaceChildren(fragment);
  });
</script>

<div class="markdown" bind:this={container}></div>
