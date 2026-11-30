# Desbloqueo de módulos desde MAIN

En un chat de iKono, abre **Crear tarea → Desbloqueo de módulos**. El asistente sugiere la TC cuando detecta una sola en el nombre del chat. Si hay varias o no encuentra ninguna, el asesor ingresa la correcta; para Esencial se permite buscar por el código base. La confirmación siempre muestra la TC completa, la negociación y el titular de Bitrix.

1. Confirma la negociación.
2. Pega una imagen del comprobante o sube el archivo (PNG, JPG, WEBP o PDF, hasta 3 MB). Sin un comprobante válido no se habilita la creación.
3. Revisa la vista previa y confirma. No se abre otra pestaña durante la creación.
4. Copia el enlace de la tarea para usarlo en TryAdmin. El asistente no desbloquea la plataforma. La tarjeta del enlace queda visible hasta cerrarla con la X.

Se crea una tarea del grupo SAC TiendasOn con el título `TC completa - DESBLOQUEO DE MÓDULOS`, negociación y compañía asociadas, comprobante adjunto en Bitrix, Guadalupe como responsable y la cuenta autenticada del asesor como propietaria. Gestión SAC toma el celular de la cabecera de iKono cuando hay exactamente uno; de lo contrario registra solo `iKono`. El destino es **Escalado Cartera**, independientemente del valor del campo personalizado Tipificación TI. No se escalan negociaciones marcadas como internas o de prueba.

Si Bitrix no confirma la tarea, usa **Consultar resultado** en el mismo borrador. Este botón busca el envío existente y no repite la creación. Volver a enviar el mismo archivo para la misma TC no genera otro radicado; otra atención con otro comprobante sí puede generar una nueva tarea.

## Sin chat de iKono

En iKono (también desde el panel general), abre **Crear tarea** y pulsa el **+** de la esquina inferior derecha. Ingresa la TC de forma manual; no se reutiliza el cliente, celular ni TC de la conversación abierta. Confirma la negociación y el titular, selecciona **Llamada**, **Correo** o **Gestión interna**, y adjunta el comprobante. La vista previa muestra el origen. Solo al confirmar se envía a Bitrix: el origen queda en Gestión SAC y en la descripción, sin teléfono de iKono. Conserva las mismas reglas de autorización, vínculo CRM, comprobante y Escalado Cartera.

La protección contra duplicados usa TC, negociación y comprobante también al cambiar de canal. Si ya se radicó por otro canal no se modifica ni se genera otra tarea.

## Activación de producción

- `BITRIX_UNLOCK_LIVE_ENABLED=true` habilita solo instalaciones autorizadas en `BITRIX_UNLOCK_LIVE_REFS`. `BITRIX_UNLOCK_LIVE_ACTORS` vincula cada referencia válida al ID Bitrix del asesor. No se aceptan IDs de propietario proporcionados por el navegador.
- `BITRIX_UNLOCK_WEBHOOK_URL` define la conexión explícita. Si no existe, `BITRIX_UNLOCK_LIVE_USE_TIPIFICADOR=true` permite reutilizar la conexión del Tipificador. **La identidad del webhook y el perfil que Bitrix devuelve deben coincidir con el asesor autorizado**. Un webhook de un asesor no autoriza a los demás; para ampliar el acceso se necesita una conexión de escritura verificada por asesor.
- `BITRIX_UNLOCK_RESPONSIBLE_ID` configura la responsable; `BITRIX_UNLOCK_TASK_FIELDS` mapea `tc`, `product`, `priority`, `category`, `detail` y `phone` a los campos reales. La TC y la identificación se contrastan con los campos configurados del CRM.
- `BITRIX_UNLOCK_DRIVE_FOLDER_ID` permite seleccionar una carpeta autorizada; si no se indica, se busca la raíz inequívoca del Drive del grupo SAC. No se requieren carpetas o enlaces externos en el flujo del asesor.
- `BITRIX_UNLOCK_QA_ENABLED` debe quedar desactivado en producción. Los casos automatizados internos se mantienen como cobertura, no como opciones para el asesor.

Antes de ampliar el acceso, verificar sin escritura el perfil, Drive, campos y etapa del grupo. Tras el primer uso autorizado, abrir el radicado y contrastar ambos vínculos CRM, propietario, responsable, comprobante, campos y etapa. En caso de duda se puede desactivar la escritura con `BITRIX_UNLOCK_LIVE_ENABLED=false` y redesplegar, sin alterar tareas existentes.
