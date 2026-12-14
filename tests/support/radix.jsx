// A real Radix Tabs component, exclusively used by the loopback test fixture.
import React from "react";
import {createRoot} from "react-dom/client";
import * as Tabs from "@radix-ui/react-tabs";

window.changes=[];
window.actions=0;
function Lesson() {
  return <Tabs.Root id="lesson-tabs" defaultValue="description" data-slot="tabs"
    onValueChange={value=>window.changes.push(value)}>
    <Tabs.List data-slot="tabs-list" aria-label="Informações da aula">
      <Tabs.Trigger data-slot="tabs-trigger" value="description">Descrição</Tabs.Trigger>
      <Tabs.Trigger data-slot="tabs-trigger" value="materials">Materiais<span>3</span></Tabs.Trigger>
    </Tabs.List>
    <Tabs.Content value="description" data-slot="tabs-content">Descrição da aula</Tabs.Content>
    <Tabs.Content value="materials" data-slot="tabs-content">
      {["Primeira aula.pdf","Diálogo.pdf","Áudio.mp3"].map(file=>
        <section key={file}>
          <div><strong>{file}</strong><p>{file.endsWith("pdf")?"PDF":"MP3"} - 100 KB</p></div>
          <button type="button" onClick={()=>window.actions++}>Download</button>
        </section>
      )}
    </Tabs.Content>
    <Tabs.Content value="chapters" data-slot="tabs-content">Capítulos</Tabs.Content>
  </Tabs.Root>;
}
createRoot(document.querySelector("#root")).render(<Lesson/>);
