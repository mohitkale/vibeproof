const form = document.querySelector("#sign-in");
const message = document.querySelector("#message");

form.addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const answer = await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    message.textContent = answer.ok ? "You are signed in." : (await answer.json()).error;
    if (answer.ok) await showNotes();
  } catch {
    message.textContent = "We could not reach the server. Check your connection and try again.";
  }
});

async function showNotes() {
  const { notes } = await (await fetch("/api/notes")).json();
  document.querySelector("#notes").replaceChildren(...notes.map(note => {
    const item = document.createElement("li");
    item.textContent = note.title;
    return item;
  }));
}
