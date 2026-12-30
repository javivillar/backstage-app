import type { Messages } from '../i18n';

/** Texts of the tab IDE of an application: opening its code in the IDE service (Eclipse Che). */
export const IDE: Messages = {
  'ide.title': { en: 'Open the code', es: 'Abrir el código' },
  'ide.sub': {
    en: 'An IDE in the browser with the code of this application and its tools: change it, try it and push it.',
    es: 'Un IDE en el navegador con el código de esta aplicación y sus herramientas: cámbialo, pruébalo y súbelo.',
  },
  'ide.repository': { en: 'Repository', es: 'Repositorio' },
  'ide.branch': { en: 'Branch', es: 'Rama' },
  'ide.open': { en: 'Open IDE', es: 'Abrir IDE' },
  'ide.newWindow': { en: 'opens in a new tab', es: 'se abre en una pestaña nueva' },
  'ide.generic': {
    en: 'This branch has no devfile.yaml: it opens with the generic tools, without its database or its commands.',
    es: 'Esta rama no tiene devfile.yaml: se abre con las herramientas genéricas, sin su base de datos ni sus comandos.',
  },
  'ide.noBranches': {
    en: 'The branches could not be read from GitHub. The button opens the default one.',
    es: 'No se pudieron leer las ramas de GitHub. El botón abre la rama por defecto.',
  },
  'ide.who': { en: 'You need to be in the group ide-users: ask the administrator of the program.', es: 'Necesitas estar en el grupo ide-users: pídeselo al administrador del programa.' },
  'ide.github': {
    en: 'The first time, GitHub asks for your permission. You can push only where your GitHub account can.',
    es: 'La primera vez, GitHub te pide permiso. Solo puedes subir cambios donde tu cuenta de GitHub pueda.',
  },
  'ide.backup': {
    en: 'The IDE stops when you leave it and keeps your files, but there is no backup: push what you want to keep.',
    es: 'El IDE se para cuando lo dejas y conserva tus ficheros, pero no hay copia de seguridad: sube lo que quieras conservar.',
  },
  'ide.none': { en: 'This cluster has no IDE service', es: 'Este clúster no tiene servicio de IDE' },
  'ide.none.text': {
    en: 'It is installed once per program, only in core sites (Eclipse Che, in Development services).',
    es: 'Se instala una vez por programa, solo en sedes core (Eclipse Che, en Servicios de desarrollo).',
  },
  'ide.error': { en: 'The catalogue could not be read', es: 'No se pudo leer el catálogo' },
};
