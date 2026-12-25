/** Assinatura do PDF com certificado A1 (.pfx). O certificado e a senha são usados na hora e não ficam guardados. */
import { SignPdf } from '@signpdf/signpdf';
import { P12Signer } from '@signpdf/signer-p12';
import { renderPdf } from './pdf.mjs';
import { DEFAULT_BYTE_RANGE_PLACEHOLDER, SUBFILTER_ETSI_CADES_DETACHED } from '@signpdf/utils';
import forge from 'node-forge';
import { bad } from './errors.mjs';
/** Lê o certificado para conferir validade e mostrar de quem é, antes de assinar. */
export function readCertificate(pfx, password, now) {
  let p12; try { p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString('binary')), false, String(password ?? '')); } catch { bad('Senha errada ou arquivo de certificado inválido'); }
  const oid = forge.pki.oids, certs = p12.getBags({ bagType: oid.certBag })[oid.certBag].map(b => b.cert).filter(Boolean), key = [oid.pkcs8ShroudedKeyBag, oid.keyBag].flatMap(t => p12.getBags({ bagType: t })[t] ?? [])[0]?.key; if (!key) bad('O arquivo não tem a chave de assinatura');
  const cert = certs.find(c => c.publicKey.n && c.publicKey.n.compareTo(key.n) === 0) ?? bad('O certificado não combina com a chave'); if (now < cert.validity.notBefore || now > cert.validity.notAfter) bad(`Este certificado venceu em ${cert.validity.notAfter.toLocaleDateString('pt-BR')}`);
  const name = String(cert.subject.getField('CN')?.value ?? ''); return { name: name.split(':')[0], cpf: /:(\d{11})$/.exec(name)?.[1] ?? '', issuer: String(cert.issuer.getField('O')?.value ?? cert.issuer.getField('CN')?.value ?? ''), icp: /ICP-Brasil/i.test(String(cert.issuer.getField('O')?.value ?? '')), until: cert.validity.notAfter };
}
/** Reserva o lugar da assinatura no PDF. Os asteriscos e zeros são trocados pelo @signpdf depois de calcular o resumo. */
function placeholder(doc, { name, reason, location, now }) {
  const str = v => new String(v), sig = doc.ref({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: SUBFILTER_ETSI_CADES_DETACHED, ByteRange: [0, DEFAULT_BYTE_RANGE_PLACEHOLDER, DEFAULT_BYTE_RANGE_PLACEHOLDER, DEFAULT_BYTE_RANGE_PLACEHOLDER], Contents: Buffer.alloc(16_384), Reason: str(reason), Name: str(name), Location: str(location), M: now }); // eslint-disable-line no-new-wrappers
  const widget = doc.ref({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', Rect: [0, 0, 0, 0], V: sig, T: str('Assinatura'), F: 132, P: doc.page.dictionary }); doc.page.annotations.push(widget);
  doc.initForm(); Object.assign(doc._root.data.AcroForm.data, { SigFlags: 3, NeedAppearances: false, Fields: [widget] }); for (const r of [sig, widget]) r.end();
}
export async function signPdf(content, pfx, password, { now, reason, location }) {
  const who = readCertificate(pfx, password, now), pdf = await renderPdf({ ...content, prepare: doc => placeholder(doc, { name: who.name, reason, location: location || 'Brasil', now }) });
  return { who, pdf: await new SignPdf().sign(pdf, new P12Signer(pfx, { passphrase: String(password) }), now) };
}
