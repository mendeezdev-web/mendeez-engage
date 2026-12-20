"use client"
import { createContext, useContext } from 'react'
import type { P } from './model'

export interface Upload { id: string; name: string; url: string }
export interface SavedTimer { id: string; name: string; props: P }

export interface EditorEnv {
  uploads: Upload[]
  addUpload: (file: File) => void
  savedTimers: SavedTimer[]
  saveTimer: (name: string, props: P) => void
}

export const EditorContext = createContext<EditorEnv>({ uploads: [], addUpload: () => {}, savedTimers: [], saveTimer: () => {} })
export const useEditorEnv = () => useContext(EditorContext)
