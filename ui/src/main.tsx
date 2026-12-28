import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import Painel from "./painel";
import "./index.css";
createRoot(document.getElementById("root")!).render(<StrictMode><Painel /></StrictMode>);
