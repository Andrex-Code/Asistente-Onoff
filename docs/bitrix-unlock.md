# Desbloqueo de módulos desde MAIN

En **Crear tarea → Prueba sin TC**, el asesor confirma una operación real sobre el grupo SAC TiendasOn. No usa TC, cliente ni Cartera; siempre usa el PNG ficticio incluido y se verifica **Finalizadas Solicitud**. Una activación tiene un solo radicado de prueba: **Consultar resultado** verifica el mismo envío y no agrega otra tarea.

En **Desbloqueo de módulos**, tras confirmar la coincidencia exacta de TC y titular, el asesor pega o sube el comprobante (PDF/JPG/PNG/WEBP, hasta 3 MB). El borrador aparece automáticamente. **Confirmar y crear tarea** valida compañía y negociación en el servidor, protege contra dobles envíos, adjunta el archivo, escribe los campos personalizados configurados y verifica la tarea en **Escalado Cartera**. El resultado permanece visible hasta cerrar con la X, con acceso directo y **Copiar enlace**. No hay escritura en TryAdmin.

## Activar primero solo la prueba

- `BITRIX_UNLOCK_WEBHOOK_URL`: webhook entrante exclusivo para esta función, en el portal oficial. Debe estar autorizado para tareas y Drive en SAC. Añadir CRM cuando se vaya a verificar el flujo con TC. Nunca incluir el webhook en la extensión, Git ni chat.
- `BITRIX_UNLOCK_DRIVE_FOLDER_ID`: carpeta de Drive de Bitrix ya autorizada para la carga temporal/adjunto; se puede utilizar una existente. El asesor ve el archivo en la tarea, no tiene que manejar una carpeta.
- `BITRIX_UNLOCK_QA_RESPONSIBLE_ID`: responsable aprobado de la prueba, que no sea Cartera.
- `BITRIX_UNLOCK_QA_REFS`: referencias de activaciones individuales autorizadas, separadas por comas. La referencia sola no autentica: se valida el token de la instalación y que no esté revocado. Los tokens legados de consulta no sirven para escribir.
- `BITRIX_UNLOCK_QA_ENABLED=true`, con `BITRIX_UNLOCK_LIVE_ENABLED` ausente o falso. Usa el Blob privado existente para reservar una creación y reconciliar, sin guardar comprobantes ni datos del cliente en el registro.

Desplegar y recargar la extensión. Confirmar una sola vez, abrir el resultado y verificar la imagen, el grupo y la etapa. Comprobar que **Copiar enlace** funciona, que el resultado no se cierra solo y que comprobar el resultado devuelve el mismo radicado. No basta con pruebas simuladas.

Una vez aprobada la prueba, confirmar con SAC la taxonomía de desbloqueo y el responsable. Configurar `BITRIX_UNLOCK_RESPONSIBLE_ID`, `BITRIX_UNLOCK_LIVE_REFS` y `BITRIX_UNLOCK_TASK_FIELDS`: JSON con las claves `tc`, `product`, `priority`, `category`, `detail`, cada una con `field` (código de campo de tarea) y las cuatro últimas con `value` (valor real aceptado por Bitrix). Ni la taxonomía ni los códigos se deducen de otro flujo. La identificación utiliza el campo de compañía ya configurado. Activar `BITRIX_UNLOCK_LIVE_ENABLED=true` únicamente tras esos controles y la autorización del piloto con cliente.

El punto de entrada solo llama a métodos fijos de Bitrix. Verifica el WebDAV mediante la asociación del archivo, no por el nombre solamente. Los errores inciertos conservan la reserva; no se repite automáticamente `tasks.task.add`. La misma operación puede recuperar un radicado por su identificador de integración. Los fallos de verificación no son éxito.

Para la prueba solamente, se puede reutilizar la conexión de servidor ya usada por Tipificador: `BITRIX_UNLOCK_QA_USE_TIPIFICADOR=true`. Si no se configura una carpeta explícita, la prueba busca el Drive de SAC TiendasOn por ID de grupo, exige una única coincidencia y usa su raíz para el archivo ficticio. Esta excepción nunca se usa en modo real. Si el webhook no tiene permiso sobre Drive, la prueba se detiene sin crear una tarea sin comprobante.

## Prueba por el editor nativo

El botón **Prueba sin TC** de MAIN usa la sesión del asesor en Bitrix, no el webhook. Abre el editor detallado de SAC desde su tablero, pega una imagen ficticia en la descripción y comprueba la vista previa antes de guardar. No requiere cambiar permisos de TI y no utiliza fotos de clientes. Si Bitrix asigna nombres como `clipboard (1).png`, sigue verificando que sea el único adjunto y que aparezca dentro del editor. El guardado se reserva antes de hacer clic; una recarga no repite el envío. El flujo de clientes sigue desactivado hasta validar ese recorrido.

**Ruta actual para la prueba:** MAIN usa el backend, no el editor nativo ni otra pestaña. El asesor adjunta o pega una imagen ficticia; el servidor la exige y usa el webhook del Tipificador con Drive para guardar el adjunto y verifica la tarea en SAC. La prueba está restringida a instalaciones explícitamente autorizadas y recupera el mismo radicado para la misma imagen sin crear duplicados. No se habilitan clientes reales.

### Prueba controlada con TC

El menú **Prueba con TC** exige una negociación de prueba exacta y una imagen ficticia. `BITRIX_UNLOCK_QA_DEAL` se configura solo en el servidor, con `tc`, `dealId`, `companyId`, `dealTitle` y `companyTitle` confirmados en Bitrix; no se guarda en el repositorio. Usa la activación de QA, un registro de idempotencia separado de la prueba sin TC y vincula la negociación y la compañía en la tarea. La etapa permitida es **Finalizadas Solicitud**. No prueba la clasificación de Cartera ni habilita el flujo real.

El buscador de desbloqueos acepta el código base de Esencial y ofrece las coincidencias de dos sufijos numéricos. La confirmación y la escritura conservan el valor completo de Bitrix. Si la respuesta del CRM queda truncada, se solicita un código más específico.

En la prueba con TC y en producción, `BITRIX_UNLOCK_TASK_FIELDS` también incluye `phone.field` (Gestión SAC). La prueba registra «PRUEBA INTERNA», no teléfonos. En producción se toma un único celular válido de la compañía verificada; si no existe o hay varios, no se elige uno. `BITRIX_UNLOCK_RESPONSIBLE_ID` aplica a ambas modalidades con TC; el autor es independiente. La prueba con TC exige una sola activación QA y `BITRIX_UNLOCK_QA_CREATOR_ID`. Para producción, `BITRIX_UNLOCK_LIVE_ACTORS` debe asociar cada referencia permitida al ID Bitrix del asesor verificado; no se admite un autor enviado por el cliente ni se usa al dueño del webhook como reemplazo.
