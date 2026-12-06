import { ScrollViewStyleReset } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

const gaMeasurementId = process.env.EXPO_PUBLIC_GA_MEASUREMENT_ID?.trim();
const isValidGaMeasurementId = gaMeasurementId ? /^G-[A-Z0-9]{6,}$/i.test(gaMeasurementId) : false;

// This file is web-only and used to configure the root HTML for every
// web page during static rendering.
// The contents of this function will be rendered in global scope, so use
// <script> tags to define global variables.
export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <meta name="description" content="Serverless route sharing platform for outdoor enthusiasts." />
        <meta property="og:site_name" content="OpenRoutes" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="theme-color" content="#00BA63" />

        {isValidGaMeasurementId && gaMeasurementId ? (
          <>
            <script
              async
              src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaMeasurementId)}`}
            />
            <script
              dangerouslySetInnerHTML={{
                __html: `window.dataLayer=window.dataLayer||[];window.gtag=function(){window.dataLayer.push(arguments);};window.gtag('js',new Date());window.gtag('config',${JSON.stringify(gaMeasurementId)},{send_page_view:false});`,
              }}
            />
          </>
        ) : null}

        {/*
          This link tag is essential for iOS PWA icons.
          We use /openroutes/ because of the basePath in app.json.
        */}
        <link rel="apple-touch-icon" href="/openroutes/apple-touch-icon.png" />
        <link rel="manifest" href="/openroutes/manifest.json" />

        {/*
          Disable body scrolling on web. This makes ScrollView components work closer to how they do on native.
          However, body scrolling is often nice to have for mobile web. If you want to enable it, remove this line.
        */}
        <ScrollViewStyleReset />

        <style dangerouslySetInnerHTML={{ __html: `html, body { min-height: 100%; background-color: transparent; }` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
