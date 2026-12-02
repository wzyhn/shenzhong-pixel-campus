const button = document.querySelector("#copy-prompt");
const prompt = document.querySelector("#creator-prompt");
const status = document.querySelector("#copy-status");

button.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(prompt.value);
    status.textContent = "已复制，可以发给你的 AI。";
  } catch {
    prompt.focus();
    prompt.select();
    status.textContent = "已选中提示词，可以手动复制。";
  }
});
