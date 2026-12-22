import { render } from "preact";
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/start.css";
import "./styles/room.css";
import "./styles/overlay.css";
import "./styles/hall.css";
import "./styles/admin.css";
import { App } from "./app";
import { pruneIdentities } from "./storage";

async function boot() {
  // Dev-only mock backend (`?mock`). `import.meta.env.DEV` is false in production builds,
  // so this branch and the dynamic import are removed from the bundle.
  if (import.meta.env.DEV && new URLSearchParams(location.search).has("mock")) {
    const { installMock } = await import("./net/mock");
    installMock();
  }
  pruneIdentities();
  render(<App />, document.getElementById("app")!);
}

void boot();
