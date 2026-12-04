const { Transformer } = require('@parcel/plugin')
const { compileLabel } = require('../plugins/label.ts')

module.exports = new Transformer({
  async transform({ asset }) {
    asset.setCode(compileLabel(await asset.getCode()))
    return [asset]
  },
})
