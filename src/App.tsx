import { useEffect, useState } from 'react'
import EditorScreen from './editor/Editor'
import Library from './library/Library'
import { requestPersistentStorage } from './storage/db'
import { DialogHost } from './ui/dialog'
import { AiHost } from './ai/AiHost'
import UpdatePrompt from './UpdatePrompt'

type Route = { screen: 'library' } | { screen: 'editor'; id: string }

const ROUTE_KEY = 'presentdrawing.lastOpen.v1'

export default function App() {
  // Zuletzt geöffnete Präsentation wieder öffnen (iPad beendet Apps im Hintergrund gern)
  const [route, setRoute] = useState<Route>(() => {
    const id = sessionStorage.getItem(ROUTE_KEY)
    return id ? { screen: 'editor', id } : { screen: 'library' }
  })

  useEffect(() => {
    void requestPersistentStorage()
  }, [])

  useEffect(() => {
    if (route.screen === 'editor') sessionStorage.setItem(ROUTE_KEY, route.id)
    else sessionStorage.removeItem(ROUTE_KEY)
  }, [route])

  return (
    <>
      {route.screen === 'library' ? (
        <Library onOpen={(id) => setRoute({ screen: 'editor', id })} />
      ) : (
        <EditorScreen
          key={route.id}
          id={route.id}
          onBack={() => setRoute({ screen: 'library' })}
          onOpen={(id) => setRoute({ screen: 'editor', id })}
        />
      )}
      <AiHost />
      <DialogHost />
      <UpdatePrompt />
    </>
  )
}
