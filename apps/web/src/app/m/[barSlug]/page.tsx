import { MesaClient } from '@/components/MesaClient';

export default async function MesaBarPage({
  params,
  searchParams,
}: {
  params: Promise<{ barSlug: string }>;
  searchParams: Promise<{ table?: string }>;
}) {
  const { barSlug } = await params;
  const { table } = await searchParams;
  return <MesaClient barSlug={barSlug} initialTable={table ?? ''} />;
}
