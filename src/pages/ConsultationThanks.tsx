// Page /consultation-ecommerce/merci — page de confirmation simple.
//
// AUCUN événement de conversion ici : la redirection cal.com vers cette page n'est
// pas activée (option payante) et « Schedule » est envoyé côté serveur par Make
// (API Conversions Meta). Le pixel n'y envoie que PageView, comme la landing.
import { useEffect } from 'react';
import { DaftimeLogo } from '@/components/brand/Logo';
import { PAGE_PATH } from '@/landing-consultation/config';
import { THANKS } from '@/landing-consultation/content';

export default function ConsultationThanks() {
  useEffect(() => {
    document.title = 'Rendez-vous confirmé — Daftime Advisory';
  }, []);

  return (
    <main className="sur-nuit trame flex min-h-screen flex-col antialiased">
      <div className="mx-auto w-full max-w-3xl px-5 pt-6">
        <DaftimeLogo title="Daftime Advisory" className="h-[20px] w-auto text-coton" />
      </div>
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-5 py-16">
        <h1 className="titre text-[40px] text-ciel sm:text-[60px]">{THANKS.title}</h1>
        <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-muted-foreground">{THANKS.text}</p>
        <a
          href={PAGE_PATH}
          className="mt-10 inline-flex min-h-[44px] items-center text-[15px] font-medium text-foreground underline underline-offset-4"
        >
          ← {THANKS.back}
        </a>
      </div>
    </main>
  );
}
