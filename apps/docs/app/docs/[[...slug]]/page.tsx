import { notFound } from "next/navigation";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import components from "fumadocs-ui/mdx";
import { source } from "../../../lib/source";

export function generateStaticParams() {
  return source.generateParams();
}

type Props = { params: Promise<{ slug?: string[] }> };

async function getPage({ params }: Props) {
  return source.getPage((await params).slug) ?? notFound();
}

export async function generateMetadata(props: Props) {
  const { data } = await getPage(props);
  return { title: data.title, description: data.description };
}

export default async function Page(props: Props) {
  const { data } = await getPage(props);
  const { body: Body, toc } = await data.load();
  return <DocsPage toc={toc}>
    <DocsTitle>{data.title}</DocsTitle>
    <DocsDescription>{data.description}</DocsDescription>
    <DocsBody><Body components={components}/></DocsBody>
  </DocsPage>;
}
