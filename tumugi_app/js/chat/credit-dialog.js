// =========================================
// js/chat/credit-dialog.js
// クレジットの窓：声・立ち絵と、使っているソフトの表記を出す（中身は index.html に書いてある）。
// =========================================
import * as DialogFocus from "./dialog-focus.js";
import * as Input from "./input.js";

export function openCreditModal() {
  const modal = document.getElementById("creditModal");
  if (!modal) return;
  modal.style.display = "flex";
  DialogFocus.opened(modal, { onEscape: closeCreditModal });
}

export function closeCreditModal() {
  const modal = document.getElementById("creditModal");
  if (!modal) return;
  DialogFocus.closing(modal, Input.focusTextInputWhenReady);
  modal.style.display = "none";
}
