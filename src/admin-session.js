export async function checkAdminSession({ signal } = {}) {
  const response = await fetch("/.netlify/functions/admin-auth", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "verifySession" }),
    signal,
  });
  if (response.status === 401) return false;
  if (!response.ok) throw new Error("Your session could not be checked. Please retry.");
  return true;
}
