import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import java from "highlight.js/lib/languages/java";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import json from "highlight.js/lib/languages/json";
import bash from "highlight.js/lib/languages/bash";
import sql from "highlight.js/lib/languages/sql";

Object.entries({ javascript, typescript, python, java, xml, css, json, bash, sql })
  .forEach(([name, language]) => hljs.registerLanguage(name, language));

export const highlightCode = value => hljs.highlightAuto(value);

export function highlightPost(html) {
  const container = document.createElement("div");
  container.innerHTML = html;
  container.querySelectorAll("pre code").forEach(code => {
    const result = highlightCode(code.textContent || "");
    code.innerHTML = result.value;
    code.classList.add("hljs");
    if (result.language) code.dataset.language = result.language;
  });
  return container.innerHTML;
}
