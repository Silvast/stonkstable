import { describe, it, expect } from 'vitest'
import { parseNordnetOrder, parseNordnetText, parseFinnishNumber } from './nordnetParser'

const SAMPLE = `Vahvista toimeksianto
Vahvista alla olevat tiedot, jotta arvot ovat varmasti oikeat

* Instrumentti
MINI L NOKIA NORDNET FI24
* Osta/myy
Myyntitoimeksianto
* Tili
Uusi nousu
 · 20339206
* ToimeksiantotyyppiLimit
* Määrä200
* Hinta/kpl1,92 EUR
* Voimassaolo (valitun pvm. loppuun asti)22.10.2026
* Välityspalkkio−0,00 EUR
* Yhteensä384,00 EUR`

const BUY = `Vahvista toimeksianto
* Instrumentti: MINI L NOKIA NORDNET FI24
* Osta/myy: Ostotoimeksianto
* Tili: Uusi nousu · 20339206
* Toimeksiantotyyppi: Limit
* Määrä: 100
* Hinta/kpl: 1,62 EUR
* Voimassaolo (valitun pvm. loppuun asti): 22.10.2026
* Välityspalkkio: −1,00 EUR
* Yhteensä: 163,00 EUR`

const parsed = (text: string) => {
    const result = parseNordnetOrder(text)
    if (!result.ok) throw new Error(`Expected the paste to parse, missing ${result.missing.join(', ')}`)
    return result
}

describe('parseNordnetOrder', () => {
    it('reads the sell order confirmation pasted from the Nordnet site', () => {
        const result = parsed(SAMPLE)

        expect(result.order).toEqual({
            side: 'sell',
            instrument: 'MINI L NOKIA NORDNET FI24',
            account: 'Uusi nousu · 20339206',
            orderType: 'Limit',
            quantity: 200,
            price: 1.92,
            currency: 'EUR',
            commission: 0,
            total: 384,
            validUntil: '2026-10-22',
        })
        expect(result.warnings).toEqual([])
    })

    it('reads a buy order whose values sit on the label line', () => {
        const result = parsed(BUY)

        expect(result.order.side).toBe('buy')
        expect(result.order.quantity).toBe(100)
        expect(result.order.price).toBe(1.62)
        expect(result.order.commission).toBe(1)
        expect(result.order.account).toBe('Uusi nousu · 20339206')
        expect(result.warnings).toEqual([])
    })

    it('reads values that are on their own lines', () => {
        const result = parsed(`Instrumentti
NOKIA
Osta/myy
Ostotoimeksianto
Määrä
250
Hinta/kpl
0,80 EUR`)

        expect(result.order).toMatchObject({ side: 'buy', instrument: 'NOKIA', quantity: 250, price: 0.8 })
    })

    it('copes with no bullets, extra spaces and CRLF line endings', () => {
        const result = parsed(`  Instrumentti   MINI L NOKIA NORDNET FI24\r\n- Osta/myy\r\nMyyntitoimeksianto\r\n• Määrä  200\r\nHinta/kpl  1,92 EUR\r\n`)

        expect(result.order).toMatchObject({ side: 'sell', instrument: 'MINI L NOKIA NORDNET FI24', quantity: 200, price: 1.92 })
    })

    it('unwraps a Markdown link and keeps a nordnet.fi url', () => {
        const result = parsed('Instrumentti\n[MINI L NOKIA NORDNET FI24](https://www.nordnet.fi/tuote/1234)\nOsta/myy\nOstotoimeksianto\nMäärä10\nHinta/kpl1,00 EUR')

        expect(result.order.instrument).toBe('MINI L NOKIA NORDNET FI24')
        expect(result.order.instrumentUrl).toBe('https://www.nordnet.fi/tuote/1234')
    })

    it('drops a Markdown link to somewhere else', () => {
        const result = parsed('Instrumentti\n[MINI L NOKIA NORDNET FI24](https://example.com/tuote/1234)\nOsta/myy\nOstotoimeksianto\nMäärä10\nHinta/kpl1,00 EUR')

        expect(result.order.instrument).toBe('MINI L NOKIA NORDNET FI24')
        expect(result.order.instrumentUrl).toBeUndefined()
    })

    it('reads a price with a space as the thousands separator', () => {
        const result = parsed('Instrumentti\nNOKIA\nOsta/myy\nOstotoimeksianto\nMäärä1 000\nHinta/kpl12 345,50 EUR')

        expect(result.order.quantity).toBe(1000)
        expect(result.order.price).toBe(12345.5)
        expect(result.order.currency).toBe('EUR')
    })

    it('warns when the total does not match quantity × price but still parses', () => {
        const result = parsed('Instrumentti\nNOKIA\nOsta/myy\nOstotoimeksianto\nMäärä100\nHinta/kpl1,62 EUR\nYhteensä200,00 EUR')

        expect(result.order.quantity).toBe(100)
        expect(result.warnings).toEqual(["Total doesn't match quantity × price"])
    })

    it('does not warn for a buy with commission whose total is qty × price + commission', () => {
        const result = parsed('Instrumentti\nNOKIA\nOsta/myy\nOstotoimeksianto\nMäärä100\nHinta/kpl1,62 EUR\nVälityspalkkio−1,00 EUR\nYhteensä163,00 EUR')

        expect(result.warnings).toEqual([])
    })

    it('does not warn for a sell with commission whose total is qty × price − commission', () => {
        const result = parsed('Instrumentti\nNOKIA\nOsta/myy\nMyyntitoimeksianto\nMäärä100\nHinta/kpl1,62 EUR\nVälityspalkkio−1,00 EUR\nYhteensä161,00 EUR')

        expect(result.warnings).toEqual([])
    })

    it('reports a missing price', () => {
        const result = parseNordnetOrder('Instrumentti\nNOKIA\nOsta/myy\nOstotoimeksianto\nMäärä100')

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.missing).toEqual(['price'])
        expect(result.partial.instrument).toBe('NOKIA')
        expect(result.partial.quantity).toBe(100)
    })

    it('reports everything it could not find in English text', () => {
        const result = parseNordnetOrder('Order confirmation\nInstrument: Nokia\nQuantity: 100\nPrice: 1,62')

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.missing).toEqual(['instrument', 'side', 'quantity', 'price'])
    })

    it('reports everything it could not find in empty text', () => {
        const result = parseNordnetOrder('   \n\n  ')

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.missing).toEqual(['instrument', 'side', 'quantity', 'price'])
    })

    it('does not read a label from the middle of a line', () => {
        const result = parsed('Instrumentti\nTILI OY NORDNET FI24\nOsta/myy\nOstotoimeksianto\nMäärä10\nHinta/kpl1,00 EUR')

        expect(result.order.instrument).toBe('TILI OY NORDNET FI24')
        expect(result.order.account).toBeUndefined()
    })
})

describe('parseFinnishNumber', () => {
    it.each([
        ['1 234,50 EUR', 1234.5],
        ['1 234,50', 1234.5],
        ['1 234,50', 1234.5],
        ['1,92', 1.92],
        ['1.92', 1.92],
        ['200', 200],
        ['−0,00', 0],
        ['-12,40 EUR', -12.4],
        ['1 000', 1000],
    ])('reads %s as %d', (text, expected) => {
        expect(parseFinnishNumber(text)).toBe(expected)
    })

    it('returns null when there is no number', () => {
        expect(parseFinnishNumber('EUR')).toBeNull()
        expect(parseFinnishNumber('')).toBeNull()
    })
})


// Tesseract output for two overlapping screenshots of the app's order details screen
const SCREENSHOT_TOP = `<
Toimeksiannon tiedot
Osta - 2.12.2026
Nimi T SHRT NVIDIA NORDNET FI25
Kuvaus T SHRT NVIDIA NORDNET FI25
Tili (A01) Uusi nousu
Toimeksiantotyyppi Limit
Määrä 173
Toimeksiantohinta 2,51 EUR
Voimassaolo 2.12.2026
Toteutunut (kpl) 173
Tatotimiat (%) 10N0%
Tätä tilausta ei voi muokata tai poistaa.
Yleisnäkymä Seurantalistat Etsi Fiidi Markkina`

const SCREENSHOT_BOTTOM = `<
Toimeksiantohinta 2,51 EUR
Voimassaolo 2.12.2026
Toteutunut (kpl) 173
Toteutunut (%) 100%
Toteutunut keskihinta 2,50 EUR w
Tila Valmis
Toimeksiannon ID 700466583
Päivitetty 2.12.2026 - 12.29
Tätä tilausta ei voi muokata tai poistaa.`

describe('parseNordnetText with the app order details screen', () => {
    it('reads both screenshots and prefers the executed average price', () => {
        const result = parseNordnetText(`${SCREENSHOT_TOP}\n\n${SCREENSHOT_BOTTOM}`)
        if (!result.ok) throw new Error(`missing ${result.missing.join(', ')}`)

        expect(result.order).toEqual({
            side: 'buy',
            instrument: 'T SHRT NVIDIA NORDNET FI25',
            account: 'Uusi nousu',
            orderType: 'Limit',
            quantity: 173,
            price: 2.5,
            currency: 'EUR',
            commission: 0,
            validUntil: '2026-12-02',
            date: '2026-12-02',
        })
        expect(result.warnings).toEqual(['The screenshot does not show the commission: add it if you paid one'])
    })

    it('falls back to the order price and says so when only the top screenshot is given', () => {
        const result = parseNordnetText(SCREENSHOT_TOP)
        if (!result.ok) throw new Error('expected to parse')
        expect(result.order.price).toBe(2.51)
        expect(result.warnings[0]).toMatch(/Toteutunut keskihinta/)
    })

    it('reads a sell, the commission and labels that lost their diacritics', () => {
        const result = parseNordnetText(`Myy · 5.1.2027
Nimi MINI L NOKIA NORDNET FI24
Maara 200
Toteutunut keskihinta 1,92 EUR
Valityspalkkio 3,00 EUR
Tila Valmis`)
        if (!result.ok) throw new Error('expected to parse')
        expect(result.order).toMatchObject({ side: 'sell', quantity: 200, price: 1.92, commission: 3, date: '2027-01-05' })
        expect(result.warnings).toEqual([])
    })

    it('warns when the order is not filled', () => {
        const result = parseNordnetText(`Osta · 2.12.2026\nNimi ABC\nMäärä 10\nToimeksiantohinta 1,00 EUR\nToteutunut keskihinta 1,00 EUR\nTila Peruttu`)
        if (!result.ok) throw new Error('expected to parse')
        expect(result.warnings).toContain('The order status is "Peruttu", not Valmis')
    })

    it('reports what is missing from the bottom screenshot alone', () => {
        const result = parseNordnetText(SCREENSHOT_BOTTOM)
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.missing).toEqual(['instrument', 'side'])
            expect(result.partial).toMatchObject({ quantity: 173, price: 2.5, date: '2026-12-02' })
        }
    })

    it('still reads the pasted web confirmation', () => {
        expect(parseNordnetText(SAMPLE)).toEqual(parseNordnetOrder(SAMPLE))
    })
})

describe('parseNordnetText with the app order confirmation', () => {
    const APP_BUY = `Osto: TSHRT AMD NORDNET FI25 2)
Tili Uusi nousu
Toimeksiantotyyppi Limit
Määrä 29
Hinta 16,23 EUR
Summa 470,67 EUR
Voimassa 2.12.
Transaktiokulu 0,00 EUR
Yhteensä 470,67 EUR`

    it('reads the instrument from the Osto line, the price from Hinta and the commission from Transaktiokulu', () => {
        const result = parseNordnetText(APP_BUY)
        if (!result.ok) throw new Error(`missing ${result.missing.join(', ')}`)
        expect(result.order).toEqual({
            side: 'buy',
            instrument: 'TSHRT AMD NORDNET FI25',
            account: 'Uusi nousu',
            orderType: 'Limit',
            quantity: 29,
            price: 16.23,
            currency: 'EUR',
            commission: 0,
            total: 470.67,
        })
        expect(result.warnings).toEqual([])
    })

    it('reads a sell with a commission and a chevron after the name', () => {
        const result = parseNordnetText(`Myynti: MINI L NOKIA NORDNET FI24 ›
Määrä 200
Hinta 1,92 EUR
Transaktiokulu 3,00 EUR
Yhteensä 381,00 EUR`)
        if (!result.ok) throw new Error('expected to parse')
        expect(result.order).toMatchObject({ side: 'sell', instrument: 'MINI L NOKIA NORDNET FI24', quantity: 200, price: 1.92, commission: 3, total: 381 })
        expect(result.warnings).toEqual([])
    })
})

describe('parseNordnetText with the app transaction view', () => {
    // Tesseract output for one screenshot of a transaction (Osto · 2026-12-02)
    const TRANSACTION = `10.07 & = a
<
-471 EUR ()
Osto : 2026-12-02 *
Nimi T SHRT AMD NORDNET FI25
Kuvaus T SHRT AMD NORDNET FI25
Tili (A01) Uusi nousu
Määrä 29
Kurssi 16,23 EUR
Summa —-470,67 EUR
Saldo 2,24 EUR
Kirjauspäivä 2026-12-02
Kauppapäivä 2026-12-02
Maksupäivä 2026-12-04
PP maansa aN
m 035 G& 4
Yleisnäkymä — Seurantalistat Etsi
Fiidi Markkina
Vie`

    it('reads the instrument from Nimi, the price from Kurssi and the commission from Summa', () => {
        const result = parseNordnetText(TRANSACTION)
        if (!result.ok) throw new Error(`missing ${result.missing.join(', ')}`)
        expect(result.order).toEqual({
            side: 'buy',
            instrument: 'T SHRT AMD NORDNET FI25',
            account: 'Uusi nousu',
            quantity: 29,
            price: 16.23,
            currency: 'EUR',
            commission: 0,
            date: '2026-12-02',
        })
        expect(result.warnings).toEqual([])
    })

    it('reads a sell and works the commission out of Summa', () => {
        const result = parseNordnetText(`Myynti · 2026-12-05
Nimi T SHRT AMD NORDNET FI25
Määrä 29
Kurssi 17,00 EUR
Summa 490,00 EUR
Kauppapäivä 2026-12-05`)
        if (!result.ok) throw new Error('expected to parse')
        expect(result.order).toMatchObject({ side: 'sell', quantity: 29, price: 17, commission: 3, date: '2026-12-05' })
    })
})
