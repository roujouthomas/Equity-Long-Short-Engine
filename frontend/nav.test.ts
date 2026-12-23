import assert from "node:assert/strict"
import { test } from "node:test"
import { pageOf, searchEntries, type Entry } from "./nav.ts"

test("page d’une adresse : anciennes adresses, sous-pages et accueil par défaut", () => {
  assert.equal(pageOf(""), "home")
  assert.equal(pageOf("strategies"), "strategies")
  assert.equal(pageOf("strategies/B/risque"), "strategies")
  assert.equal(pageOf("portefeuille/A/2025-07"), "portfolio")
  assert.equal(pageOf("research/SAP.DE"), "research")
  assert.equal(pageOf("inconnue"), null)
})

test("recherche : accents ignorés, tous les mots requis, début du nom d’abord", () => {
  const entries: Entry[] = [
    { label: "Portefeuille de février 2024", hint: "Stratégie A", hash: "#1", group: "Mois" },
    { label: "Stratégie A", hint: "Performance", hash: "#2", group: "Pages" },
    { label: "SAP SE", hint: "SAP.DE", hash: "#3", group: "Titres" },
  ]
  assert.deepEqual(searchEntries(entries, "strategie a").map((e) => e.hash), ["#2", "#1"])
  assert.deepEqual(searchEntries(entries, "fevrier 2024").map((e) => e.hash), ["#1"])
  assert.deepEqual(searchEntries(entries, "sap.de").map((e) => e.hash), ["#3"])
  assert.equal(searchEntries(entries, "introuvable").length, 0)
  assert.equal(searchEntries(entries, "", 2).length, 2)
})
