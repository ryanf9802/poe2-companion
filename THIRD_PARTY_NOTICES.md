# Third-party notices

poe2c is not affiliated with or endorsed by Grinding Gear Games. Path of Exile is a trademark of Grinding Gear Games, and the game's text, names and data belong to them.

## Path of Building (PoE2)

The base type, source and modifier text of unique items is read at build time, as text, from the unique item files of the same project (`src/Data/Uniques/*.lua`; the item data in them is (c) Grinding Gear Games), and the effect text of passive skills (and whether a passive is only available to the Oracle ascendancy) is read at build time from the passive tree data of Path of Building for Path of Exile 2, <https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2> (`src/TreeData/<version>/tree.lua`). Which passives a Time-Lost jewel's modifier goes to is read the same way from `src/Data/ModJewel.lua` and `ModVeiled.lua`. Path of Building is released under the MIT licence:

```
MIT License

Copyright (c) 2016 David Gowor

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

poe2c also reads the player's own saved builds and codes (decision 0036). That reader (`src/engine/pob/`) follows Path of Building's save code and XML parser (`runtime/lua/xml.lua`). The test builds in `src/engine/pob/fixtures/` are PoB-PoE2 builds copied from ExileLens (<https://github.com/arewoz/ExileLens>, `fixtures/builds/public_corpus/`: `core04_weapon_swap.xml` and `core04_melee_weapon.xml`), MIT licence, copyright (c) 2026 ExileLens contributors, under the same licence terms as below. They are used by the tests only and not shipped.

## whisper.cpp and its speech model

Voice input downloads, on first use, the official build of whisper.cpp (<https://github.com/ggml-org/whisper.cpp>, MIT licence, copyright (c) 2023-2026 The ggml authors) and an English Whisper model converted for it (<https://huggingface.co/ggerganov/whisper.cpp>, MIT licence; Whisper is by OpenAI, also MIT). Neither is shipped with the app.

## repoe-fork/poe2

The game data tables are built from the export of the game's data files at <https://github.com/repoe-fork/poe2>.

## poe2wiki.net

Wiki text is used under CC BY-NC-SA 3.0, with the page named and linked in each answer: <https://www.poe2wiki.net>.
