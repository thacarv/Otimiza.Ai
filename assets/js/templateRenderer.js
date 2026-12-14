/**
 * Classe que gerencia a renderização visual do currículo
 */
class TemplateRenderer {
    constructor(language) {
        this.lang = language;
        this.t = RESUME_CONFIG.i18n[language] || RESUME_CONFIG.i18n.pt;
    }

    _escapeHtml(value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    _safeHref(url) {
        if (!url) return null;
        const trimmed = String(url).trim();
        if (/^(https?:\/\/|mailto:|tel:)/i.test(trimmed)) {
            return this._escapeHtml(trimmed);
        }
        return null;
    }

    render(data, theme) {
        const resumeHtml = theme === 'startup'
            ? this._renderStartup(data)
            : this._renderStandard(data, theme);

        let finalHtml = `<div class="resume-page">${resumeHtml}</div>`;

        if (data.cover_letter) {
            const headerHtml = this._renderHeader(data, theme);
            finalHtml += `
                <div class="page-break" style="page-break-before: always; margin-top: 50px;"></div>
                <div class="resume-page mt-10">
                    ${headerHtml}
                    <section class="mt-12">
                        <h2 class="text-2xl font-bold border-b-2 border-gray-800 mb-6 pb-2 uppercase tracking-wider">
                            ${this._escapeHtml(this.t.cover_letter)}
                        </h2>
                        <p class="text-gray-700 whitespace-pre-line leading-relaxed">
                            ${this._escapeHtml(data.cover_letter)}
                        </p>
                    </section>
                </div>`;
        }

        return finalHtml;
    }

    _renderHeader(data, theme) {
        const isCentered = ['classic', 'minimalist'].includes(theme);
        return `
            <header class="mb-8 ${isCentered ? 'text-center' : ''}">
                <h1 class="text-4xl font-bold mb-2">${this._escapeHtml(data.name || '')}</h1>
                <p class="text-xl text-gray-600 mb-4">${this._escapeHtml(data.title || '')}</p>
                <div class="text-sm flex flex-wrap gap-4 text-gray-500 ${isCentered ? 'justify-center' : ''}">
                    ${this._renderContact(data.contact)}
                </div>
            </header>`;
    }

    _renderContact(contact, stack = false) {
        if (!contact) return '';
        const items = [];

        const map = {
            email: { icon: 'fa-envelope', href: (v) => `mailto:${v}` },
            phone: { icon: 'fa-phone', href: (v) => `tel:${String(v).replace(/\D/g, '')}` },
            whatsapp: { icon: 'fa-brands fa-whatsapp', href: (v) => `https://wa.me/${String(v).replace(/\D/g, '')}` },
            linkedin: { icon: 'fa-brands fa-linkedin', href: (v) => /^https?:\/\//i.test(v) ? v : `https://${v}` },
            github: { icon: 'fa-brands fa-github', href: (v) => /^https?:\/\//i.test(v) ? v : `https://${v}` },
            location: { icon: 'fa-location-dot', href: null }
        };

        for (const [key, value] of Object.entries(contact)) {
            if (value && map[key]) {
                const config = map[key];
                const rawLabel = (key === 'linkedin' || key === 'github')
                    ? key.charAt(0).toUpperCase() + key.slice(1)
                    : value;
                const safeLabel = this._escapeHtml(rawLabel);
                const safeHref = config.href ? this._safeHref(config.href(String(value))) : null;

                const content = safeHref
                    ? `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" class="text-blue-600 hover:underline"><i class="fa-solid ${config.icon} w-4"></i> ${safeLabel}</a>`
                    : `<span><i class="fa-solid ${config.icon} w-4"></i> ${safeLabel}</span>`;

                items.push(content);
            }
        }
        return items.join(stack ? '<br>' : ' • ');
    }

    _renderSkills(skills, languages) {
        if (!skills && !languages) return '';
        let html = `<section class="mb-8"><h2>${this._escapeHtml(this.t.skills)}</h2><div class="flex flex-col gap-2">`;

        if (skills) {
            for (const [category, list] of Object.entries(skills)) {
                if (Array.isArray(list)) {
                    const safeCat = this._escapeHtml(category.replace(/_/g, ' '));
                    const safeList = list.map(item => this._escapeHtml(item)).join(', ');
                    html += `<div class="text-sm"><b class="capitalize">${safeCat}:</b> ${safeList}</div>`;
                }
            }
        }

        if (languages) {
            const langList = Object.entries(languages)
                .map(([l, level]) => `${this._escapeHtml(l)} (${this._escapeHtml(level)})`)
                .join(', ');
            html += `<div class="text-sm"><b>${this._escapeHtml(this.t.languages)}:</b> ${langList}</div>`;
        }

        return html + `</div></section>`;
    }

    _renderProjects(projects) {
        if (!projects || !projects.length) return '';
        const content = projects.map(p => {
            const safeUrl = p.github ? this._safeHref(p.github) : null;
            const safeTech = Array.isArray(p.tech) && p.tech.length
                ? `<p class="text-xs text-gray-400 uppercase font-bold mb-1">${p.tech.map(t => this._escapeHtml(t)).join(' • ')}</p>`
                : '';
            return `
            <div class="mb-5">
                <div class="flex justify-between items-baseline">
                    <h3 class="font-bold text-gray-900">${this._escapeHtml(p.name)}</h3>
                    ${safeUrl ? `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="text-xs text-blue-500">${this._escapeHtml(this.t.viewProject)}</a>` : ''}
                </div>
                ${safeTech}
                <p class="text-sm text-gray-600">${this._escapeHtml(p.description || '')}</p>
            </div>`;
        }).join('');
        return `<section class="mb-8"><h2>${this._escapeHtml(this.t.projects)}</h2>${content}</section>`;
    }

    _renderItems(items, title, isEducation = false) {
        if (!items || !items.length) return '';
        const content = items.map(item => `
            <div class="mb-5">
                <div class="flex justify-between items-baseline mb-1">
                    <h3 class="font-bold text-gray-900">${this._escapeHtml(isEducation ? item.degree : item.role)}</h3>
                    <span class="text-sm text-gray-500">${this._escapeHtml(item.period)}</span>
                </div>
                <p class="text-sm text-blue-600 mb-1">${this._escapeHtml(isEducation ? item.institution : item.company)}</p>
                ${item.description ? `<p class="text-sm text-gray-600">${this._escapeHtml(item.description)}</p>` : ''}
            </div>
        `).join('');
        return `<section class="mb-8"><h2>${this._escapeHtml(title)}</h2>${content}</section>`;
    }

    _renderStandard(data, theme) {
        let html = this._renderHeader(data, theme);

        if (data.objective) {
            html += `<section class="mb-8"><h2>${this._escapeHtml(this.t.objective)}</h2><p class="text-gray-700">${this._escapeHtml(data.objective)}</p></section>`;
        }

        html += this._renderItems(data.experience, this.t.experience);
        html += this._renderProjects(data.projects);
        html += this._renderItems(data.education, this.t.education, true);
        html += this._renderSkills(data.technical_skills, data.languages);

        if (data.additional_info) {
            html += `<section class="mb-8"><h2>${this._escapeHtml(this.t.additional_info)}</h2><p class="text-gray-700 text-sm">${this._escapeHtml(data.additional_info)}</p></section>`;
        }

        return html;
    }

    _renderStartup(data) {
        const sidebar = `
            <div class="sidebar">
                <div class="text-center mb-10">
                    <h1 class="text-2xl font-bold text-gray-900">${this._escapeHtml(data.name)}</h1>
                    <p class="text-blue-600 text-sm font-semibold uppercase tracking-wider">${this._escapeHtml(data.title)}</p>
                </div>
                <div class="flex flex-col gap-4 text-sm mb-10">${this._renderContact(data.contact, true)}</div>

                <div class="mb-8">
                    <h2 class="text-xs font-bold text-gray-400 uppercase mb-4 tracking-widest">${this._escapeHtml(this.t.skills)}</h2>
                    ${this._renderSkillsSidebar(data.technical_skills)}
                </div>

                ${data.languages ? `
                    <div class="mb-8">
                        <h2 class="text-xs font-bold text-gray-400 uppercase mb-4 tracking-widest">${this._escapeHtml(this.t.languages)}</h2>
                        <div class="text-xs">${Object.entries(data.languages).map(([l, v]) => `<div><b>${this._escapeHtml(l)}:</b> ${this._escapeHtml(v)}</div>`).join('')}</div>
                    </div>` : ''}

                ${data.additional_info ? `<div><h2>${this._escapeHtml(this.t.additional_info)}</h2><p class="text-[10px] text-gray-500">${this._escapeHtml(data.additional_info)}</p></div>` : ''}
            </div>`;

        const mainContent = `
            <div class="main-content p-10 pt-14">
                ${data.objective ? `<section class="mb-10"><h2>${this._escapeHtml(this.t.objective)}</h2><p class="text-sm text-gray-600">${this._escapeHtml(data.objective)}</p></section>` : ''}
                ${this._renderItems(data.experience, this.t.experience)}
                ${this._renderProjects(data.projects)}
                ${this._renderItems(data.education, this.t.education, true)}
            </div>`;

        return `<div class="flex">${sidebar}${mainContent}</div>`;
    }

    _renderSkillsSidebar(tech) {
        if (!tech) return '';
        let html = '';
        for (const [cat, val] of Object.entries(tech)) {
            if (Array.isArray(val)) {
                html += `<div class="mb-4">
                    <span class="text-[10px] font-bold text-gray-500 uppercase block mb-2">${this._escapeHtml(cat.replace(/_/g, ' '))}</span>
                    <div class="flex flex-wrap gap-1">
                        ${val.map(v => `<span class="bg-gray-200 text-gray-700 text-[9px] px-2 py-0.5 rounded">${this._escapeHtml(v)}</span>`).join('')}
                    </div>
                </div>`;
            }
        }
        return html;
    }
}
