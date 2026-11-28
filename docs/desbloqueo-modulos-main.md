# Desbloqueo de módulos en Asistente ONOFF

La vista de prueba se abre desde **Crear tarea → Desbloqueo de módulos** (menú del robot, junto a Plantillas) en iKono ONOFF o Bitrix ONOFF. Ingresa la TC y adjunta un comprobante de prueba. Si hay una sola coincidencia exacta, se llenan automáticamente el titular, el documento y el texto. Si hay varias negociaciones exactas, elige la correcta; si faltan datos no se inventan ni se solicita reescribirlos. Pulsa **Validar borrador** para ver el resultado. Sin comprobante válido no hay borrador listo.

Esta rama no envía el archivo, no llama a operaciones de escritura y no crea tareas. No utilizar un comprobante real en pruebas. No reutilizar permisos de consulta ni la credencial del piloto del tipificador para escribir.

## Siguiente integración, antes de habilitar envío

- Registrar la aplicación OAuth de la extensión principal en el portal ONOFF con el retorno del ID de MAIN, acceso para asesores y permisos de tareas y Disk. La consulta de negociación para autorización de escritura debe usar la cuenta del asesor.
- Confirmar identidad con Bitrix por operación y fijar el grupo SAC TiendasOn del lado servidor. Vincular la negociación exacta. No usar un checklist, tipo de incidencia o persona específica como requisito; resolver el responsable técnico requerido por Bitrix de forma autorizada, por defecto el mismo asesor salvo regla aprobada.
- Validar comprobante también en servidor, subir a una carpeta privada de Disk y pasarlo al crear la tarea, no en un comentario posterior. Correlacionar intento en un almacén privado para recuperar el radicado y evitar duplicar si Bitrix alcanzó a crear antes de un timeout. No registrar contenido del comprobante ni enviarlo a IA.
- Con datos ficticios, verificar dos cuentas, autoría, asociación CRM, visibilidad y archivo adjunto antes de activar la creación. No toca TryAdmin, pagos, cierres de iKono ni reglas del tipificador.
