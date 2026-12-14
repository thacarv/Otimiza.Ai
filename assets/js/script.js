// Inicialização Global
const app = new ResumeApp();

// Mapeamento de funções globais
window.goToStep = (s) => app.goToStep(s);
window.setLanguage = (l) => app.setLanguage(l);
window.processJson = () => app.processJson();
window.changeTheme = () => app.updatePreview();
window.copyHtml = () => app.copyHtml();
window.restartApp = () => app.restart();
window.copyTemplate = () => {
    const tx = document.getElementById('templateTextarea');
    tx.select();
    document.execCommand('copy');
    const btn = document.getElementById('copyText');
    btn.innerText = "copied()";
    setTimeout(() => btn.innerText = "copy()", 2000);
};

// Exibe atalho para o Radar quando servido via HTTP(S)
const radarLink = document.getElementById('radarLink');
if (radarLink && (window.location.protocol === 'http:' || window.location.protocol === 'https:')) {
    radarLink.classList.remove('hidden');
}

// Start
if (!new URLSearchParams(window.location.search).get('resume_id')) {
    app.goToStep(1);
}