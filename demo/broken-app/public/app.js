const root = document.querySelector("#root");
const adminKey = import.meta.env?.VITE_SUPABASE_SERVICE_ROLE_KEY;

root.innerHTML = `
  <img src="/logo.svg">
  <input name="email" placeholder="Email">
  <div class="button" onclick="signIn()">Sign in</div>
  <ul id="notes"></ul>`;

export async function showNotes() {
  const notes = await (await fetch("/api/notes", { headers: { "x-admin": adminKey } })).json();
  document.querySelector("#notes").innerHTML = notes.map(note => `<li>${note.title}</li>`).join("");
}
