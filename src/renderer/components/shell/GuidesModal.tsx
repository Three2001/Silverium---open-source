import React from 'react';
import { BookOpen, FolderGit2, Keyboard, ShieldAlert, Sparkles, X, Zap } from 'lucide-react';
import { useApp } from '../../state/AppContext';

export function GuidesModal() {
  const { guidesOpen, setGuidesOpen, t } = useApp();

  if (!guidesOpen) return null;

  const sections = [
    {
      icon: FolderGit2,
      title: t('modals.guides.sections.s1.title'),
      body: t('modals.guides.sections.s1.body'),
    },
    {
      icon: Zap,
      title: t('modals.guides.sections.s2.title'),
      body: t('modals.guides.sections.s2.body'),
    },
    {
      icon: Keyboard,
      title: t('modals.guides.sections.s3.title'),
      body: t('modals.guides.sections.s3.body'),
    },
    {
      icon: ShieldAlert,
      title: t('modals.guides.sections.s4.title'),
      body: t('modals.guides.sections.s4.body'),
    },
    {
      icon: Sparkles,
      title: t('modals.guides.sections.s5.title'),
      body: t('modals.guides.sections.s5.body'),
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={() => setGuidesOpen(false)}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#e5c17b]/25 bg-[#0f1324] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#dfe6f6]/10 bg-[#12172a]/90 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#e5c17b]/30 bg-[#e5c17b]/10 text-[#e5c17b]">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-serif text-lg font-semibold tracking-wide text-[#dfe6f6]">
                {t('modals.guides.title')}
              </h2>
              <p className="text-xs text-[#8f9bbd]">{t('modals.guides.subtitle')}</p>
            </div>
          </div>
          <button
            onClick={() => setGuidesOpen(false)}
            className="rounded-lg p-1.5 text-[#8f9bbd] transition hover:bg-white/5 hover:text-[#dfe6f6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-3 overflow-y-auto p-6">
          {sections.map((sec) => {
            const Icon = sec.icon;
            return (
              <div
                key={sec.title}
                className="rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/70 p-4"
              >
                <div className="flex items-center gap-2.5 text-sm font-semibold text-[#e5c17b]">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="font-serif tracking-wide">{sec.title}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#b8c4e0]">{sec.body}</p>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-end border-t border-[#dfe6f6]/10 bg-[#090b14]/60 px-6 py-3">
          <button
            onClick={() => setGuidesOpen(false)}
            className="rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-1.5 text-xs font-semibold text-[#090b14] transition hover:brightness-110"
          >
            {t('modals.guides.closeBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}
