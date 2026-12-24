import type { Metadata } from 'next';
import { Head } from '../../components/ui';
import { PAGES } from '../pages';

type Props = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export const generateStaticParams = () => Object.keys(PAGES).map((slug) => ({ slug }));
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const p = PAGES[slug]!;
  return { title: p.title, description: p.description, alternates: { canonical: `/${slug}/` } };
}
export default async function Page({ params }: Props) {
  const p = PAGES[(await params).slug]!;
  return <><Head title={p.title} lead={p.lead} />{p.body}</>;
}
