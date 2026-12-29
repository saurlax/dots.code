"use client";

import { useStaticSearch } from "fumadocs-core/search/client";
import { RootProvider } from "fumadocs-ui/provider/next";
import {
  SearchDialog, SearchDialogClose, SearchDialogContent, SearchDialogHeader,
  SearchDialogIcon, SearchDialogInput, SearchDialogList, SearchDialogOverlay,
} from "fumadocs-ui/components/dialog/search";
import type { SharedProps } from "fumadocs-ui/contexts/search";
import type { ReactNode } from "react";

function StaticSearch(props: SharedProps) {
  const search = useStaticSearch({ from: (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/search.json" });
  return <SearchDialog {...props} {...search}>
    <SearchDialogOverlay/>
    <SearchDialogContent>
      <SearchDialogHeader>
        <SearchDialogIcon/><SearchDialogInput/><SearchDialogClose/>
      </SearchDialogHeader>
      <SearchDialogList/>
    </SearchDialogContent>
  </SearchDialog>;
}

export function Provider({ children }: { children: ReactNode }) {
  return <RootProvider search={{ SearchDialog: StaticSearch }}>{children}</RootProvider>;
}
