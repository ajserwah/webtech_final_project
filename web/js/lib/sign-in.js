// Sending a signed-out player to the sign-in page and back. Any API call can
// fail with the shared error code "signedOut" (401); a page that can't work
// without a player sends them to /sign-in.html?next=<this page>, and the
// sign-in page brings them back here afterwards.
//
//   } catch (error) {
//     if (isSignedOut(error)) return sendToSignIn();
//     ...
//   }
//
// While faking (?fake or ?fake=<outcomes>) the sign-in page fakes too.

export function isSignedOut(error) {
  return error?.code === "signedOut";
}

// /sign-in.html?next=/play.html%3Frun%3Dr_8f3k2q (plus fake, when faking)
export function signInHref({ mode } = {}) {
  const params = new URLSearchParams();
  if (mode === "register") params.set("mode", "register");
  params.set("next", location.pathname + location.search + location.hash);
  const fake = new URLSearchParams(location.search).get("fake");
  if (fake !== null) params.set("fake", fake);
  // "fake" with no outcomes is written bare, the way the pages read it
  // Turns "fake=" (empty value) into "fake", at the start, middle or end.
  return `/sign-in.html?${params.toString().replace(/(^|&)fake=(&|$)/, "$1fake$2")}`;
}

// A page that can't load without a player replaces itself (Back from the
// sign-in page shouldn't land on a page that only sends the player there
// again). After a button press the page still works, so it stays in history:
// sendToSignIn({ keepThisPage: true }).
export function sendToSignIn({ keepThisPage = false } = {}) {
  if (keepThisPage) location.assign(signInHref());
  else location.replace(signInHref());
}
