// Carrega o noVNC (ES module) e expõe a classe RFB para o app.js (script clássico).
import RFB from '../../node_modules/@novnc/novnc/core/rfb.js';
window.RFB = RFB;
window.dispatchEvent(new Event('novnc-ready'));
