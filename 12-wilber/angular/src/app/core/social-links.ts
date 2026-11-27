import { PublicConfig } from '@shared/core/models';

export interface SocialLink { key: string; label: string; icon: string; url: string; }

const NETWORKS: { key: keyof NonNullable<PublicConfig['store']['social']>; label: string; icon: string }[] = [
  { key: 'facebook', label: 'Facebook', icon: 'fab fa-facebook-f' },
  { key: 'instagram', label: 'Instagram', icon: 'fab fa-instagram' },
  { key: 'twitter', label: 'X (Twitter)', icon: 'fab fa-twitter' },
  { key: 'youtube', label: 'YouTube', icon: 'fab fa-youtube' },
  { key: 'linkedin', label: 'LinkedIn', icon: 'fab fa-linkedin-in' },
];

/**
 * Header/footer social icons from the published store config (admin → Settings → Social media links).
 * Only networks with a link are returned, so an icon without a page is not shown (it used to link to "#").
 */
export function socialLinks(cfg: PublicConfig | null | undefined): SocialLink[] {
  const social = cfg?.store?.social ?? {};
  return NETWORKS
    .map(n => ({ ...n, url: (social[n.key] ?? '').trim() }))
    .filter(n => /^https?:\/\//i.test(n.url));
}
