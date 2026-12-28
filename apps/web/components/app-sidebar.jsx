// Adapted from shadcn/ui sidebar-07 for a single paired session.
import { Download, FileDiff, MessagesSquare, Search } from "lucide-react";
import { Button } from "@/components/ui/button";

function NavMain({ items, close }) {
  return items.map(({ title, icon: Icon, active, action }) =>
    <Button key={title} variant="ghost" size="icon" title={title} aria-label={title}
      aria-pressed={active} onClick={() => { close(); action(); }}>
      <Icon/><span>{title}</span>
    </Button>);
}

export function AppSidebar({ drawer, expanded, onConversation, panel, setPanel, download }) {
  const items = [
    { title: "Conversation", icon: MessagesSquare, active: !panel, action: onConversation },
    { title: "Search messages", icon: Search, active: panel === "Search", action: () => setPanel("Search") },
    { title: "Changes", icon: FileDiff, active: panel === "Changes", action: () => setPanel("Changes") },
  ];
  const footer = [{ title: "Download session log", icon: Download, action: download }];
  function sidebar(open) {
    const close = () => drawer.current.close();
    return <nav aria-label="Session" data-state={open ? "expanded" : "collapsed"}>
      <img alt="dots.code" src={open ? "/logo.svg" : "/mark.svg"} width={open ? 132 : 36}/>
      <NavMain items={items} close={close}/>
      <div className="grow"/>
      <NavMain items={footer} close={close}/>
    </nav>;
  }
  return <>
    {sidebar(expanded)}
    <dialog ref={drawer} aria-label="Session navigation" onClick={event => {
      if (event.target === event.currentTarget) drawer.current.close();
    }}>{sidebar(true)}</dialog>
  </>;
}
