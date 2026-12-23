import { EXTENSION_VERSION } from './shared/constants.ts';

export interface WebExtensionManifestV2 {
  manifest_version: 2;
  name: string;
  version: string;
  description: string;
  browser_specific_settings: {
    gecko_android: { strict_min_version: string };
    gecko: {
      id: string;
      strict_min_version: string;
      data_collection_permissions: { required: string[] };
    };
  };
  permissions: string[];
  icons: Record<number, string>;
  background: {
    scripts: string[];
    persistent: false;
  };
  content_scripts: Array<{
    matches: string[];
    js: string[];
    run_at: 'document_idle' | 'document_start' | 'document_end';
  }>;
  browser_action: {
    default_popup: string;
    default_icon: Record<number, string>;
    default_title?: string;
  };
  options_ui: {
    page: string;
    open_in_tab: boolean;
  };
  content_security_policy?: string;
}

export interface ManifestOptions {
  isDev?: boolean;
}

/**
 * Pure generator returning the MV2 manifest configuration for HackerSync
 */
export function generateManifest(options: ManifestOptions = {}): WebExtensionManifestV2 {
  return {
    manifest_version: 2,
    name: options.isDev ? 'HackerSync (DEV)' : 'HackerSync',
    version: EXTENSION_VERSION,
    description: 'Sync accepted HackerRank solutions directly to your GitHub repository.',
    browser_specific_settings: {
      gecko_android: { strict_min_version: '142.0' },
      gecko: {
        id: 'hackersync@muhammadali.dev',
        strict_min_version: '140.0',
        data_collection_permissions: {
          required: ['authenticationInfo', 'websiteContent'],
        },
      },
    },
    permissions: [
      'storage',
      'alarms',
      'notifications',
      'webRequest',
      'webRequestBlocking',
      'https://www.hackerrank.com/*',
      'https://api.github.com/*',
      'https://github.com/*',
    ],
    icons: {
      48: 'brand/hackersync-48.png',
      96: 'brand/hackersync-96.png',
    },
    background: {
      scripts: ['background.js'],
      persistent: false,
    },
    content_scripts: [
      {
        matches: ['https://www.hackerrank.com/*'],
        js: ['content.js'],
        run_at: 'document_idle',
      },
    ],
    browser_action: {
      default_popup: 'popup.html',
      default_title: 'HackerSync',
      default_icon: {
        16: 'brand/hackersync-16.png',
        32: 'brand/hackersync-32.png',
      },
    },
    options_ui: {
      page: 'options.html',
      open_in_tab: true,
    },
  };
}
